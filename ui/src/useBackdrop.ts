import React from 'react';

/** 同一次主键按下和松开都在遮罩上才关闭。拖选文字、拖动图片离开弹窗时，click 的目标也可能是 dialog。 */
export function useBackdrop(dismiss: () => void) {
  const pressed = React.useRef<number>();
  const outside = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget) return false;
    const { left, top, right, bottom } = event.currentTarget.getBoundingClientRect();
    return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
  };
  return {
    onPointerDownCapture(event: React.PointerEvent<HTMLDialogElement>) {
      pressed.current = event.isPrimary && event.button === 0 && outside(event) ? event.pointerId : undefined;
    },
    onPointerCancelCapture() { pressed.current = undefined; },
    onClick(event: React.MouseEvent<HTMLDialogElement>) {
      const id = pressed.current;
      pressed.current = undefined;
      if (id === undefined || !event.detail || !outside(event)) return;
      if (event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerId !== id) return;
      dismiss();
    },
  };
}
