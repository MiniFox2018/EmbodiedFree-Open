'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { QrCode, Smartphone, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

interface WeChatQrPopoverProps {
  url: string;
  sourceName: string;
  title: string;
  compact?: boolean;
}

export function WeChatQrPopover({
  url,
  sourceName,
  title,
  compact = false,
}: WeChatQrPopoverProps) {
  const [open, setOpen] = useState(false);
  const [alignMode, setAlignMode] = useState<'left' | 'right' | 'center'>('left');
  const containerRef = useRef<HTMLDivElement>(null);

  const updateAlignment = useCallback(() => {
    if (typeof window === 'undefined' || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const popoverWidth = 224;
    const vw = window.innerWidth;
    if (rect.left + popoverWidth <= vw - 12) {
      setAlignMode('left');
    } else if (rect.right - popoverWidth >= 12) {
      setAlignMode('right');
    } else {
      setAlignMode('center');
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    updateAlignment();

    function handlePointerOutside(event: PointerEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }
    function handleEsc(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }
    window.addEventListener('resize', updateAlignment);
    document.addEventListener('pointerdown', handlePointerOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('resize', updateAlignment);
      document.removeEventListener('pointerdown', handlePointerOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open, updateAlignment]);

  const positionClass =
    alignMode === 'right'
      ? 'right-0'
      : alignMode === 'center'
        ? 'left-1/2 -translate-x-1/2'
        : 'left-0';

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          updateAlignment();
          setOpen((prev) => !prev);
        }}
        aria-expanded={open}
        className={`te-keycap inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-[#FFB800] font-extrabold text-[#1C1F26] transition hover:bg-[#007F83] hover:text-white ${
          compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
        }`}
        title="微信扫码在手机端直接阅读原文"
      >
        <Smartphone className="h-3 w-3" />
        <span>{compact ? '扫码' : '📱 手机扫码读'}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="微信公众号扫码阅读"
          className={`brutalist-shadow absolute bottom-full ${positionClass} z-50 mb-2 w-56 max-w-[calc(100vw-2rem)] rounded-2xl border-2 border-slate-800 bg-slate-900 p-3`}
        >
          <div className="mb-2 flex items-center justify-between border-b-2 border-slate-800 pb-1.5">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-extrabold text-[#007F83]">
              <QrCode className="h-3 w-3" />
              WECHAT MP SCAN
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-full border border-slate-800 bg-slate-950 p-0.5 text-slate-400 hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          <div className="flex justify-center rounded-xl border-2 border-[#1C1F26] bg-white p-2.5">
            <QRCodeSVG
              value={url}
              size={144}
              bgColor="#ffffff"
              fgColor="#1C1F26"
              level="M"
            />
          </div>
          <div className="mt-2 space-y-0.5 text-center">
            <div className="text-[11px] font-extrabold text-slate-100">
              {sourceName}
            </div>
            <p className="line-clamp-2 text-[10px] font-medium leading-snug text-slate-400">
              {title}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
