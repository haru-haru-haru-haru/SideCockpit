import React, { useEffect, useRef, useState } from 'react';

export interface WidgetPixelSize {
  pxW: number;
  pxH: number;
}

interface WidgetSizeBoxProps {
  children: (size: WidgetPixelSize) => React.ReactNode;
}

/**
 * Observes a widget slot's real rendered pixel width & height (reflecting BOTH
 * the browser/iPad window dimensions AND the widget's grid w/h span) so every
 * widget can adapt its columns, density, font scale, and mode cleanly at any size.
 */
export const WidgetSizeBox: React.FC<WidgetSizeBoxProps> = ({ children }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<WidgetPixelSize>({ pxW: 0, pxH: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const update = (w: number, h: number) => {
      const rw = Math.round(w);
      const rh = Math.round(h);
      setSize((prev) => {
        if (Math.abs(prev.pxW - rw) < 6 && Math.abs(prev.pxH - rh) < 6) return prev;
        return { pxW: rw, pxH: rh };
      });
    };

    const rect = el.getBoundingClientRect();
    update(rect.width, rect.height);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cr = entry.contentRect;
        update(cr.width, cr.height);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={ref} className="home-widget-inner">
      {children(size)}
    </div>
  );
};
