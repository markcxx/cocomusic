import { CatalogError } from '../errors';
import { claimedOn, runConceptCheckIn } from './auto-check-in';
import { conceptClient as client, conceptToday, requireConceptLogin } from './concept-reward';
import { num, record, rows, text, type Raw } from './mappers';

export { conceptToday } from './concept-reward';

export interface ConceptMembership {
  claimedDay?: string;
  refreshError?: string;
  vipType?: number;
  active?: boolean;
  tier?: '超级 VIP' | '豪华 VIP' | '概念会员' | '畅听会员';
  expiresAt?: string;
  records: Array<{ date: string; status?: string }>;
}

export async function conceptMembership(): Promise<ConceptMembership> {
  const userid = requireConceptLogin();
  const day = conceptToday();
  try {
    const membership = await queryMembership(day);
    return { ...membership, claimedDay: claimedOn(userid, day) ? day : membership.claimedDay };
  } catch (error) {
    if (!claimedOn(userid, day)) throw error;
    return { records: [], claimedDay: day, refreshError: error instanceof Error ? error.message : '会员信息刷新失败' };
  }
}

/** Gifted Concept plans can be active while the general Kugou vip_type is zero. */
function membershipStatus(data: Raw, day: string) {
  const vipType = num(data.vip_type);
  const expires = (plan: Raw) => text(plan.vip_end_time ?? plan.end_time ?? plan.expire_time);
  const current = (plan: Raw) => {
    const active = plan.is_vip === undefined ? (num(plan.vip_type) ?? 0) > 0 : Number(plan.is_vip) === 1;
    if (!active) return false;
    const expiry = expires(plan);
    // Date-only plans include their last day. Kugou timestamps are in China time.
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(expiry)) {
      return Date.parse(expiry.replace(' ', 'T') + '+08:00') > Date.now();
    }
    return !/^\d{4}-\d{2}-\d{2}/.test(expiry) || expiry.slice(0, 10) >= day;
  };
  const products = rows(data.busi_vip).filter(plan => plan.busi_type === 'concept' && current(plan));
  const general = current(data);
  const concept = products.find(plan => plan.product_type === 'svip');
  const listening = products.find(plan => plan.product_type === 'tvip');
  const userType = num(data.user_type) ?? 0;
  const tier: ConceptMembership['tier'] = general && userType >= 0 && (userType & 16) ? '超级 VIP'
    : general && vipType === 6 ? '豪华 VIP' : concept ? '概念会员' : listening ? '畅听会员' : undefined;
  const plan = general ? data : concept ?? listening;
  const expiresAt = plan ? expires(plan) : products.map(expires).sort().at(-1);
  return { vipType, active: general || products.length > 0, listening: Boolean(listening), tier, expiresAt: expiresAt || undefined };
}

async function queryPlans(day: string) {
  const vip = await client.kugouRequest({ base: 'https://kugouvip.kugou.com', path: '/v1/get_union_vip', params: { busi_type: 'concept', opt_product_types: 'dvip,qvip', product_type: 'svip' } });
  if (Number(vip.status) !== 1) throw new CatalogError('概念版会员服务未返回有效结果', 502);
  return membershipStatus(record(vip.data), day);
}

export async function requireListeningPlan() {
  const userid = requireConceptLogin();
  const plan = await queryPlans(conceptToday());
  if (requireConceptLogin() !== userid) throw new CatalogError('当前账号已切换，请重新检测', 409);
  if (!plan.listening) throw new CatalogError('当前账号没有有效的畅听会员权益', 403);
}

async function queryMembership(day: string): Promise<ConceptMembership> {
  const [vip, history] = await Promise.all([
    queryPlans(day),
    client.kugouRequest({ path: '/youth/v1/activity/get_month_vip_record', params: { latest_limit: 100 } }),
  ]);
  if (Number(history.status) !== 1) throw new CatalogError('概念版会员服务未返回有效结果', 502);
  const historyData = record(history.data);
  const list = Array.isArray(history.data) ? rows(history.data) : rows(historyData.records ?? historyData.list ?? historyData.info);
  return {
    claimedDay: list.some(item => text(item.day ?? item.receive_day ?? item.date) === day && num(item.receive_vip) === 1) ? day : undefined,
    ...vip,
    records: list.map(item => ({ date: text(item.receive_day ?? item.date ?? item.day), status: text(item.receive_vip ?? item.status) || undefined })).filter(item => item.date),
  };
}

/** Manual retries and automatic check-ins share the account/day receipt and in-flight request. */
export async function claimConceptMembership() {
  const userid = requireConceptLogin();
  const result = await runConceptCheckIn(userid, true);
  if (result.status !== 'success' && result.status !== 'already-done') {
    throw Object.assign(new CatalogError(result.message, result.httpStatus), { verificationUrl: result.verificationUrl });
  }
  if (requireConceptLogin() !== userid) throw new CatalogError('当前账号已切换，请刷新后重试', 409);
  return conceptMembership();
}
