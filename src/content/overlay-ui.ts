import { formatSequenceCounter } from '../core/sanitizer';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

export interface OverlayUIController {
  showHoverOverlay(element: HTMLElement, nextCounter?: number | null): void;
  hideHoverOverlay(): void;
  showToast(type: ToastType, message: string, detail?: string): void;
  destroy(): void;
}

const SHADOW_HOST_ID = 'one-click-image-grabber-root';

const STYLES = `
  :host {
    all: initial;
    pointer-events: none !important;
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    z-index: 2147483647;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }

  .hover-box {
    position: fixed;
    pointer-events: none;
    display: none;
    box-sizing: border-box;
    border: 2px solid #2563eb;
    border-radius: 4px;
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.8), 0 4px 12px rgba(37, 99, 235, 0.2);
    transition: top 0.05s ease-out, left 0.05s ease-out, width 0.05s ease-out, height 0.05s ease-out;
    z-index: 2147483646;
  }

  .hover-badge {
    position: absolute;
    top: -12px;
    left: 6px;
    background: #0f172a;
    color: #ffffff;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.5px;
    line-height: 1;
    padding: 3px 6px;
    border-radius: 4px;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
    border: 1px solid rgba(255, 255, 255, 0.2);
    white-space: nowrap;
    user-select: none;
  }

  .toast-container {
    position: fixed;
    top: 16px;
    right: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    pointer-events: none;
    z-index: 2147483647;
  }

  .toast {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 220px;
    max-width: 380px;
    padding: 10px 14px;
    background: #0f172a;
    color: #f8fafc;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.4;
    box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.4), 0 8px 10px -6px rgba(0, 0, 0, 0.3);
    border-left: 4px solid #2563eb;
    pointer-events: auto;
    opacity: 0;
    transform: translateY(-8px) scale(0.98);
    transition: opacity 0.2s ease-out, transform 0.2s ease-out;
    box-sizing: border-box;
  }

  .toast.visible {
    opacity: 1;
    transform: translateY(0) scale(1);
  }

  .toast.toast-info {
    border-left-color: #2563eb;
  }

  .toast.toast-success {
    border-left-color: #16a34a;
  }

  .toast.toast-warning {
    border-left-color: #d97706;
  }

  .toast.toast-error {
    border-left-color: #dc2626;
  }

  .toast-icon {
    flex-shrink: 0;
    width: 16px;
    height: 16px;
  }

  .toast-content {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .toast-title {
    font-weight: 600;
    color: #ffffff;
  }

  .toast-detail {
    font-size: 11px;
    color: #94a3b8;
    margin-top: 2px;
    word-break: break-all;
  }
`;

/**
 * Creates and initializes the isolated Shadow DOM overlay for in-page UI.
 */
export function createOverlayUI(): OverlayUIController {
  // Check if host already exists
  let host = document.getElementById(SHADOW_HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = SHADOW_HOST_ID;
    document.documentElement.appendChild(host);
  }

  const shadow = host.attachShadow({ mode: 'open' });

  // Injected stylesheet
  const styleElem = document.createElement('style');
  styleElem.textContent = STYLES;
  shadow.appendChild(styleElem);

  // Hover box and badge elements
  const hoverBox = document.createElement('div');
  hoverBox.className = 'hover-box';

  const hoverBadge = document.createElement('span');
  hoverBadge.className = 'hover-badge';
  hoverBox.appendChild(hoverBadge);
  shadow.appendChild(hoverBox);

  // Toast container element
  const toastContainer = document.createElement('div');
  toastContainer.className = 'toast-container';
  shadow.appendChild(toastContainer);

  let activeHoverElement: HTMLElement | null = null;

  function updateHoverPosition() {
    if (!activeHoverElement || !activeHoverElement.isConnected) {
      hoverBox.style.display = 'none';
      activeHoverElement = null;
      return;
    }

    const rect = activeHoverElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      hoverBox.style.display = 'none';
      return;
    }

    hoverBox.style.top = `${rect.top}px`;
    hoverBox.style.left = `${rect.left}px`;
    hoverBox.style.width = `${rect.width}px`;
    hoverBox.style.height = `${rect.height}px`;
    hoverBox.style.display = 'block';
  }

  // Update hover box on scroll/resize
  window.addEventListener('scroll', updateHoverPosition, { passive: true });
  window.addEventListener('resize', updateHoverPosition, { passive: true });

  return {
    showHoverOverlay(element: HTMLElement, nextCounter?: number | null) {
      activeHoverElement = element;
      if (typeof nextCounter === 'number' && nextCounter > 0) {
        hoverBadge.textContent = `#${formatSequenceCounter(nextCounter)}`;
        hoverBadge.style.display = 'inline-block';
      } else {
        hoverBadge.textContent = '';
        hoverBadge.style.display = 'none';
      }
      updateHoverPosition();
    },

    hideHoverOverlay() {
      activeHoverElement = null;
      hoverBox.style.display = 'none';
    },

    showToast(type: ToastType, message: string, detail?: string) {
      const toast = document.createElement('div');
      toast.className = `toast toast-${type}`;

      const content = document.createElement('div');
      content.className = 'toast-content';

      const title = document.createElement('div');
      title.className = 'toast-title';
      title.textContent = message;
      content.appendChild(title);

      if (detail) {
        const detailElem = document.createElement('div');
        detailElem.className = 'toast-detail';
        detailElem.textContent = detail;
        content.appendChild(detailElem);
      }

      toast.appendChild(content);
      toastContainer.appendChild(toast);

      // Trigger entrance animation
      requestAnimationFrame(() => {
        toast.classList.add('visible');
      });

      // Auto-dismiss after 2500ms
      setTimeout(() => {
        toast.classList.remove('visible');
        setTimeout(() => {
          if (toast.parentNode === toastContainer) {
            toastContainer.removeChild(toast);
          }
        }, 200);
      }, 2500);
    },

    destroy() {
      window.removeEventListener('scroll', updateHoverPosition);
      window.removeEventListener('resize', updateHoverPosition);
      if (host && host.parentNode) {
        try {
          host.parentNode.removeChild(host);
        } catch {}
      }
      const existing = typeof document !== 'undefined' ? document.getElementById(SHADOW_HOST_ID) : null;
      if (existing && existing.parentNode) {
        try {
          existing.parentNode.removeChild(existing);
        } catch {}
      }
    },
  };
}
