type CopyFeedback = {
  success(message: string): unknown;
  error(message: string): unknown;
};

/** Copy display text locally, and report the result only after the clipboard settles. */
export async function copyTrackText(text: string, feedback: CopyFeedback, successMessage = '已复制') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    feedback.error('复制失败');
    return;
  }
  feedback.success(successMessage);
}
