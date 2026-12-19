import React, { useEffect, useState } from 'react';
import { Check, Columns2, Heart, X } from 'lucide-react';
import { resolvePhotoPreviewUrl } from '../services/bridgeApi';
import { GalleryPhoto } from '../types/studio';
import { WatermarkedProofCanvas } from './WatermarkedProofCanvas';

interface GalleryCompareModalProps {
  open: boolean;
  onClose: () => void;
  photos: GalleryPhoto[];
  bookingCode: string;
  previewCryptoKey?: string;
  balancePaid: boolean;
  selectionLocked: boolean;
  watermarkTampered?: boolean;
  onToggleSelect: (photoId: string) => void;
}

export const GalleryCompareModal: React.FC<GalleryCompareModalProps> = ({
  open,
  onClose,
  photos,
  bookingCode,
  previewCryptoKey,
  balancePaid,
  selectionLocked,
  watermarkTampered = false,
  onToggleSelect,
}) => {
  const [leftId, setLeftId] = useState<string>('');
  const [rightId, setRightId] = useState<string>('');

  useEffect(() => {
    if (!open || photos.length === 0) return;
    setLeftId((prev) => (photos.some((p) => p.id === prev) ? prev : photos[0].id));
    setRightId((prev) =>
      photos.some((p) => p.id === prev) ? prev : (photos[1]?.id ?? photos[0].id),
    );
  }, [open, photos]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open || photos.length < 2) return null;

  const leftPhoto = photos.find((p) => p.id === leftId) ?? photos[0];
  const rightPhoto = photos.find((p) => p.id === rightId) ?? photos[1] ?? photos[0];

  const renderSlot = (
    slotLabel: string,
    photo: GalleryPhoto,
    selectedId: string,
    onChangeId: (id: string) => void,
  ) => {
    const previewSrc = resolvePhotoPreviewUrl(photo);
    return (
      <div className="flex flex-col rounded-2xl border border-[#1E1C1A]/12 bg-white overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[#1E1C1A]/10 bg-[#FAF8F5]">
          <span className="text-xs font-semibold text-[#1E1C1A]/75">{slotLabel}</span>
          <select
            value={selectedId}
            onChange={(e) => onChangeId(e.target.value)}
            aria-label={`Chọn ảnh cho ${slotLabel}`}
            className="max-w-[210px] rounded-lg border border-[#1E1C1A]/20 bg-white px-2.5 py-1 text-xs font-medium text-[#1E1C1A]"
          >
            {photos.map((p, idx) => (
              <option key={p.id} value={p.id}>
                #{idx + 1} · {p.filename} {p.selected ? '★' : ''}
              </option>
            ))}
          </select>
        </div>

        <div
          data-protected-media={!balancePaid ? 'true' : undefined}
          className={`relative aspect-[4/3] w-full bg-[#EFECE6] ${!balancePaid ? 'select-none' : ''}`}
        >
          {previewSrc ? (
            !balancePaid ? (
              <div className="relative h-full w-full">
                <WatermarkedProofCanvas
                  src={previewSrc}
                  alt={photo.filename}
                  bookingCode={bookingCode}
                  driveFileId={photo.driveFileId}
                  previewCryptoKey={previewCryptoKey}
                  maxDimension={900}
                  blurred={watermarkTampered}
                  className="h-full w-full object-contain"
                />
                <div
                  data-watermark-shield="true"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
                >
                  <span className="-rotate-12 select-none font-mono text-xs font-bold tracking-[0.25em] text-white/45 drop-shadow">
                    NOSTALDERN PROOF · {bookingCode}
                  </span>
                </div>
              </div>
            ) : (
              <img
                src={previewSrc}
                alt={photo.filename}
                referrerPolicy="no-referrer"
                className="h-full w-full object-contain"
              />
            )
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-[#1E1C1A]/50">
              Không có ảnh xem trước
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-[#1E1C1A]/10">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[#1E1C1A]">{photo.filename}</p>
            <p className="text-[11px] text-[#1E1C1A]/55">
              {photo.selected ? 'Đã chọn retouch' : 'Chưa chọn'}
            </p>
          </div>
          <button
            type="button"
            disabled={selectionLocked}
            onClick={() => onToggleSelect(photo.id)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
              photo.selected
                ? 'bg-[#B86E4B] text-white'
                : 'border border-[#1E1C1A]/20 bg-white text-[#1E1C1A] hover:border-[#B86E4B]'
            }`}
          >
            {photo.selected ? <Check className="w-3.5 h-3.5" /> : <Heart className="w-3.5 h-3.5" />}
            {photo.selected ? 'Đã chọn' : 'Chọn ảnh này'}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl rounded-3xl bg-[#FAF8F5] border border-[#1E1C1A]/15 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 bg-white border-b border-[#1E1C1A]/10">
          <div className="flex items-center gap-2.5">
            <Columns2 className="w-5 h-5 text-[#B86E4B]" />
            <div>
              <h3 id="compare-modal-title" className="font-serif text-xl font-semibold text-[#1E1C1A]">
                So sánh 2 ảnh song song
              </h3>
              <p className="text-xs text-[#1E1C1A]/60">
                Đặt cạnh nhau để soi biểu cảm & ánh sáng trước khi chốt ảnh retouch
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng so sánh ảnh"
            className="w-9 h-9 rounded-full border border-[#1E1C1A]/15 flex items-center justify-center text-[#1E1C1A]/70 hover:bg-[#1E1C1A]/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid md:grid-cols-2 gap-4">
          {renderSlot('Ảnh bên trái', leftPhoto, leftPhoto.id, setLeftId)}
          {renderSlot('Ảnh bên phải', rightPhoto, rightPhoto.id, setRightId)}
        </div>
      </div>
    </div>
  );
};
