/** Restore the current extension's content script on tabs opened before installation. */
export async function ensureContentScript(tabId: number): Promise<void> {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'OIG_PING' });
    if (response?.ready) return;
  } catch {
    // A newly installed/reloaded extension has no receiver on existing tabs.
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  const response = await chrome.tabs.sendMessage(tabId, { type: 'OIG_PING' });
  if (!response?.ready) throw new Error('Không thể khởi tạo tiện ích trên trang này');
}
