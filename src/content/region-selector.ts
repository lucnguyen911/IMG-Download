/**
 * Region Selection Overlay for One Click Image Grabber (V1.5)
 * Renders an isolated Shadow DOM overlay that allows users to drag a selection rectangle.
 * Fully supports 4-direction dragging, dynamic dimension badge, and safe Escape cancellation.
 * Ensures the overlay is completely removed and painted over before triggering tab capture.
 */

import { hasValidExtensionContext } from '../core/runtime-safety';

export interface RegionSelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

export type RegionSelectionCallback = (rect: RegionSelectionRect) => void;
export type RegionCancelCallback = () => void;

export class RegionSelector {
  private host: HTMLElement | null = null;
  private svgPath: SVGPathElement | null = null;
  private selectionBox: HTMLElement | null = null;
  private sizeBadge: HTMLElement | null = null;

  private isSelecting = false;
  private startX = 0;
  private startY = 0;
  private currentX = 0;
  private currentY = 0;

  private onSelected?: RegionSelectionCallback;
  private onCancel?: RegionCancelCallback;

  // Bound event listener references for clean teardown
  private boundPointerDown = this.handlePointerDown.bind(this);
  private boundPointerMove = this.handlePointerMove.bind(this);
  private boundPointerUp = this.handlePointerUp.bind(this);
  private boundKeyDown = this.handleKeyDown.bind(this);
  private boundContextMenu = this.handleContextMenu.bind(this);
  private boundWheel = this.handleWheel.bind(this);
  private boundVisibilityChange = this.handleVisibilityChange.bind(this);
  private boundBlur = this.handleBlur.bind(this);

  /**
   * Checks whether the selection overlay is currently active in the DOM.
   */
  public isActive(): boolean {
    return this.host !== null;
  }

  /**
   * Starts region selection mode.
   * If an existing overlay is already active, dismisses it first.
   */
  public start(onSelected: RegionSelectionCallback, onCancel?: RegionCancelCallback): void {
    if (!hasValidExtensionContext()) {
      return;
    }

    if (this.host) {
      this.cancel();
    }

    this.onSelected = onSelected;
    this.onCancel = onCancel;
    this.isSelecting = false;

    this.createOverlayDOM();
    this.attachEventListeners();
  }

  /**
   * Cancels active selection mode and removes all visual artifacts.
   */
  public cancel(): void {
    this.cleanup();
    if (this.onCancel) {
      this.onCancel();
    }
  }

  private createOverlayDOM(): void {
    const host = document.createElement('div');
    host.id = 'oig-region-select-host';
    host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;';

    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
      }
      .oig-overlay-container {
        position: fixed;
        top: 0;
        left: 0;
        width: 100vw;
        height: 100vh;
        z-index: 2147483647;
        cursor: crosshair;
        user-select: none;
        -webkit-user-select: none;
        touch-action: none;
      }
      .oig-mask-svg {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
      }
      .oig-selection-box {
        position: absolute;
        border: 2px solid #2563eb;
        box-sizing: border-box;
        pointer-events: none;
        display: none;
      }
      .oig-size-badge {
        position: absolute;
        background: #2563eb;
        color: #ffffff;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 11px;
        line-height: 1.2;
        padding: 3px 6px;
        border-radius: 4px;
        font-weight: 600;
        letter-spacing: 0.3px;
        pointer-events: none;
        white-space: nowrap;
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.25);
        display: none;
      }
      .oig-hint-toast {
        position: absolute;
        top: 16px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(17, 24, 39, 0.85);
        backdrop-filter: blur(4px);
        color: #ffffff;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        padding: 6px 14px;
        border-radius: 6px;
        pointer-events: none;
        font-weight: 500;
        box-shadow: 0 4px 6px rgba(0, 0, 0, 0.2);
      }
    `;

    const container = document.createElement('div');
    container.className = 'oig-overlay-container';

    // SVG Mask Path
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'oig-mask-svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('fill', 'rgba(0, 0, 0, 0.45)');
    path.setAttribute('fill-rule', 'evenodd');

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    path.setAttribute('d', `M 0 0 H ${vw} V ${vh} H 0 Z`);
    svg.appendChild(path);
    this.svgPath = path;

    // Selection border box
    const box = document.createElement('div');
    box.className = 'oig-selection-box';
    this.selectionBox = box;

    // Size badge
    const badge = document.createElement('div');
    badge.className = 'oig-size-badge';
    this.sizeBadge = badge;

    // Top instruction hint
    const hint = document.createElement('div');
    hint.className = 'oig-hint-toast';
    hint.textContent = 'Kéo chuột để chọn vùng chụp • Nhấn Escape để hủy';

    container.appendChild(svg);
    container.appendChild(box);
    container.appendChild(badge);
    container.appendChild(hint);

    shadow.appendChild(style);
    shadow.appendChild(container);

    document.documentElement.appendChild(host);
    this.host = host;
  }

  private attachEventListeners(): void {
    window.addEventListener('pointerdown', this.boundPointerDown, { capture: true, passive: false });
    window.addEventListener('pointermove', this.boundPointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', this.boundPointerUp, { capture: true, passive: false });
    window.addEventListener('keydown', this.boundKeyDown, { capture: true, passive: false });
    window.addEventListener('contextmenu', this.boundContextMenu, { capture: true, passive: false });
    window.addEventListener('wheel', this.boundWheel, { capture: true, passive: false });
    window.addEventListener('blur', this.boundBlur);
    document.addEventListener('visibilitychange', this.boundVisibilityChange);
  }

  private detachEventListeners(): void {
    window.removeEventListener('pointerdown', this.boundPointerDown, { capture: true });
    window.removeEventListener('pointermove', this.boundPointerMove, { capture: true });
    window.removeEventListener('pointerup', this.boundPointerUp, { capture: true });
    window.removeEventListener('keydown', this.boundKeyDown, { capture: true });
    window.removeEventListener('contextmenu', this.boundContextMenu, { capture: true });
    window.removeEventListener('wheel', this.boundWheel, { capture: true });
    window.removeEventListener('blur', this.boundBlur);
    document.removeEventListener('visibilitychange', this.boundVisibilityChange);
  }

  private handlePointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();

    // Right click cancels selection
    if (e.button === 2) {
      this.cancel();
      return;
    }

    // Only respond to primary left button
    if (e.button !== 0) return;

    this.isSelecting = true;
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.currentX = e.clientX;
    this.currentY = e.clientY;

    this.updateSelectionDisplay();
  }

  private handlePointerMove(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();

    if (!this.isSelecting) return;

    this.currentX = Math.max(0, Math.min(e.clientX, window.innerWidth));
    this.currentY = Math.max(0, Math.min(e.clientY, window.innerHeight));

    this.updateSelectionDisplay();
  }

  private handlePointerUp(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();

    if (!this.isSelecting) return;
    this.isSelecting = false;

    this.currentX = Math.max(0, Math.min(e.clientX, window.innerWidth));
    this.currentY = Math.max(0, Math.min(e.clientY, window.innerHeight));

    const x = Math.min(this.startX, this.currentX);
    const y = Math.min(this.startY, this.currentY);
    const width = Math.abs(this.currentX - this.startX);
    const height = Math.abs(this.currentY - this.startY);

    // Reject accidental tiny clicks/drags (< 10px in width or height)
    if (width < 10 || height < 10) {
      this.cancel();
      return;
    }

    const rect: RegionSelectionRect = {
      x,
      y,
      width,
      height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };

    const callback = this.onSelected;

    // 1. Immediately remove overlay from DOM so it doesn't appear in screenshot
    this.cleanup();

    // 2. Wait for double requestAnimationFrame render barrier so screen paints completely clean
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeout(() => {
          if (callback) {
            callback(rect);
          }
        }, 16);
      });
    });
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.cancel();
    }
  }

  private handleContextMenu(e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.cancel();
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    e.stopPropagation();
  }

  private handleBlur(): void {
    this.cancel();
  }

  private handleVisibilityChange(): void {
    if (document.visibilityState === 'hidden') {
      this.cancel();
    }
  }

  private updateSelectionDisplay(): void {
    if (!this.svgPath || !this.selectionBox || !this.sizeBadge) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const x = Math.min(this.startX, this.currentX);
    const y = Math.min(this.startY, this.currentY);
    const width = Math.abs(this.currentX - this.startX);
    const height = Math.abs(this.currentY - this.startY);

    if (width > 0 && height > 0) {
      // SVG path cutout with fill-rule="evenodd"
      this.svgPath.setAttribute(
        'd',
        `M 0 0 H ${vw} V ${vh} H 0 Z M ${x} ${y} H ${x + width} V ${y + height} H ${x} Z`
      );

      // Border box positioning
      this.selectionBox.style.display = 'block';
      this.selectionBox.style.left = `${x}px`;
      this.selectionBox.style.top = `${y}px`;
      this.selectionBox.style.width = `${width}px`;
      this.selectionBox.style.height = `${height}px`;

      // Size badge positioning
      this.sizeBadge.style.display = 'block';
      this.sizeBadge.textContent = `${Math.round(width)} × ${Math.round(height)}`;

      // Position badge either above or below the selection rectangle to stay within viewport
      const badgeY = y >= 28 ? y - 26 : y + height + 6;
      const badgeX = Math.min(x, vw - 90);
      this.sizeBadge.style.left = `${badgeX}px`;
      this.sizeBadge.style.top = `${badgeY}px`;
    } else {
      this.svgPath.setAttribute('d', `M 0 0 H ${vw} V ${vh} H 0 Z`);
      this.selectionBox.style.display = 'none';
      this.sizeBadge.style.display = 'none';
    }
  }

  private cleanup(): void {
    this.detachEventListeners();
    if (this.host && this.host.parentNode) {
      this.host.parentNode.removeChild(this.host);
    }
    this.host = null;
    this.svgPath = null;
    this.selectionBox = null;
    this.sizeBadge = null;
    this.isSelecting = false;
  }
}

export const regionSelector = new RegionSelector();
