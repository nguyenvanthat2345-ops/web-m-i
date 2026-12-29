import { Check, Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { AddonItem, CustomPromoCode, SeasonalCampaign } from '../../types/studio';
import { formatVnd, hasCampaignPromoCodeCollision } from '../../utils/studioLogic';

interface AdminPromosPanelProps {
  customPromos: CustomPromoCode[];
  campaigns: SeasonalCampaign[];
  addons: AddonItem[];
  onUpsertPromo: (promo: CustomPromoCode) => void;
  onDeletePromo: (id: string) => void;
}

export function AdminPromosPanel({
  customPromos,
  campaigns,
  addons,
  onUpsertPromo,
  onDeletePromo,
}: AdminPromosPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [discountType, setDiscountType] = useState<'fixed' | 'percent' | 'free_addon'>('fixed');
  const [discountValue, setDiscountValue] = useState<number>(15000);
  const [freeAddonId, setFreeAddonId] = useState<string>('fast-delivery');
  const [minOrder, setMinOrder] = useState<number>(69000);
  const [expiresAt, setExpiresAt] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const toggleAddons = addons.filter((a) => a.type === 'toggle');

  const resetForm = () => {
    setEditingId(null);
    setCode('');
    setLabel('');
    setDiscountType('fixed');
    setDiscountValue(15000);
    setFreeAddonId('fast-delivery');
    setMinOrder(69000);
    setExpiresAt('');
    setNote('');
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanedCode = code.trim().toUpperCase().replace(/\s+/g, '');
    if (cleanedCode.length < 2) {
      setError('Mã giảm giá cần ít nhất 2 ký tự (VD: BANTHAN20).');
      return;
    }

    const duplicatePromo = customPromos.find(
      (p) => p.code.trim().toUpperCase() === cleanedCode && p.id !== editingId,
    );
    if (duplicatePromo) {
      setError(`Mã giảm giá "${cleanedCode}" đã tồn tại. Vui lòng chọn mã khác hoặc sửa mã đang có.`);
      return;
    }

    const duplicateCampaign = campaigns.find(
      (campaign) => campaign.promoCode.trim().toUpperCase() === cleanedCode,
    );
    if (hasCampaignPromoCodeCollision(cleanedCode, campaigns) && duplicateCampaign) {
      setError(
        `Mã "${cleanedCode}" đang được dùng cho chiến dịch ${duplicateCampaign.shortName}. Hãy chọn mã khác để không ghi đè ưu đãi mùa.`,
      );
      return;
    }

    const chosenAddon = toggleAddons.find((a) => a.id === freeAddonId);
    const rawVal = Math.max(0, Math.round(Number(discountValue) || 0));
    const finalValue =
      discountType === 'free_addon'
        ? Math.min(50_000_000, chosenAddon?.price ?? rawVal)
        : discountType === 'percent'
          ? Math.min(100, rawVal)
          : Math.min(50_000_000, rawVal);
    const safeMinOrder = Math.min(50_000_000, Math.max(0, Math.round(Number(minOrder) || 0)));

    const autoLabel =
      discountType === 'percent'
        ? `Giảm ${finalValue}% (đơn từ ${formatVnd(safeMinOrder)})`
        : discountType === 'free_addon'
          ? `Tặng ${chosenAddon?.name || 'Add-on'} (đơn từ ${formatVnd(safeMinOrder)})`
          : `Giảm ${formatVnd(finalValue)} (đơn từ ${formatVnd(safeMinOrder)})`;

    const existing = editingId ? customPromos.find((p) => p.id === editingId) : null;

    onUpsertPromo({
      id: editingId || `promo-${Date.now()}`,
      code: cleanedCode,
      label: label.trim() || autoLabel,
      discountType,
      discountValue: finalValue,
      freeAddonId: discountType === 'free_addon' ? freeAddonId : undefined,
      minOrder: safeMinOrder,
      enabled: existing ? existing.enabled : true,
      expiresAt: expiresAt.trim() || undefined,
      note: note.trim() || undefined,
    });
    resetForm();
  };

  const startEdit = (promo: CustomPromoCode) => {
    setEditingId(promo.id);
    setCode(promo.code);
    setLabel(promo.label);
    setDiscountType(promo.discountType);
    setDiscountValue(promo.discountValue);
    setFreeAddonId(promo.freeAddonId || 'fast-delivery');
    setMinOrder(promo.minOrder);
    setExpiresAt(promo.expiresAt || '');
    setNote(promo.note || '');
    setError(null);
  };

  return (
    <div className="space-y-6">
      {/* Create / Edit Promo Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-hairline bg-surface p-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline pb-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">
              {editingId ? 'Chỉnh sửa mã giảm giá' : 'Tạo mã giảm giá mới'}
            </h2>
            <p className="mt-1 text-xs text-ink-secondary">
              Khách nhập mã này ở mục Đặt lịch sẽ được tự động trừ tiền hoặc tặng dịch vụ ngay lập
              tức.
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-season underline"
            >
              Hủy sửa
            </button>
          )}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="promo-code" className="block text-xs font-medium text-ink-secondary">
              Mã giảm giá *
            </label>
            <input
              id="promo-code"
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="VD: BANTHAN20"
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm font-bold uppercase text-ink"
            />
          </div>

          <div>
            <label htmlFor="promo-type" className="block text-xs font-medium text-ink-secondary">
              Kiểu ưu đãi
            </label>
            <select
              id="promo-type"
              value={discountType}
              onChange={(e) => {
                const nextType = e.target.value as 'fixed' | 'percent' | 'free_addon';
                setDiscountType(nextType);
                if (nextType === 'percent') {
                  setDiscountValue((v) => Math.min(100, Math.max(0, v)));
                }
              }}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            >
              <option value="fixed">Giảm thẳng tiền (VNĐ)</option>
              <option value="percent">Giảm theo phần trăm (%)</option>
              <option value="free_addon">Tặng miễn phí dịch vụ thêm</option>
            </select>
          </div>

          {discountType === 'free_addon' ? (
            <div>
              <label htmlFor="promo-addon" className="block text-xs font-medium text-ink-secondary">
                Dịch vụ tặng kèm
              </label>
              <select
                id="promo-addon"
                value={freeAddonId}
                onChange={(e) => setFreeAddonId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
              >
                {toggleAddons.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatVnd(a.price)})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label htmlFor="promo-val" className="block text-xs font-medium text-ink-secondary">
                {discountType === 'percent' ? 'Phần trăm giảm (%)' : 'Số tiền giảm (VNĐ)'}
              </label>
              <input
                id="promo-val"
                type="number"
                min={0}
                max={discountType === 'percent' ? 100 : 50000000}
                step={discountType === 'percent' ? 1 : 1000}
                value={discountValue}
                onChange={(e) => {
                  const raw = Math.max(0, Math.round(Number(e.target.value) || 0));
                  setDiscountValue(
                    discountType === 'percent' ? Math.min(100, raw) : Math.min(50_000_000, raw),
                  );
                }}
                className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
              />
            </div>
          )}

          <div>
            <label htmlFor="promo-min" className="block text-xs font-medium text-ink-secondary">
              Đơn tối thiểu áp dụng (VNĐ)
            </label>
            <input
              id="promo-min"
              type="number"
              min={0}
              max={50000000}
              step={1000}
              value={minOrder}
              onChange={(e) =>
                setMinOrder(Math.min(50_000_000, Math.max(0, Math.round(Number(e.target.value) || 0))))
              }
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div>
            <label htmlFor="promo-label" className="block text-xs font-medium text-ink-secondary">
              Mô tả ưu đãi hiển thị cho khách
            </label>
            <input
              id="promo-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Để trống sẽ tự tạo mô tả gọn"
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div>
            <label htmlFor="promo-expiry" className="block text-xs font-medium text-ink-secondary">
              Ngày hết hạn (tùy chọn)
            </label>
            <input
              id="promo-expiry"
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="mt-3 text-xs font-medium text-red-700 dark:text-red-300">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-xl bg-season px-5 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90"
          >
            {editingId ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {editingId ? 'Lưu cập nhật mã' : 'Tạo mã giảm giá'}
          </button>
        </div>
      </form>

      {/* Custom Promos List */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex items-center justify-between gap-2 border-b border-hairline pb-4">
          <h3 className="text-base font-semibold text-ink">
            Mã giảm giá riêng bạn đã tạo ({customPromos.length})
          </h3>
        </div>

        {customPromos.length === 0 ? (
          <p className="py-6 text-center text-xs text-ink-muted">
            Chưa có mã giảm giá riêng nào. Tạo mã đầu tiên ở khung phía trên!
          </p>
        ) : (
          <div className="mt-4 divide-y divide-[var(--border-hairline)]">
            {customPromos.map((promo) => (
              <div
                key={promo.id}
                className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag className="h-3.5 w-3.5 text-season" />
                    <span className="font-mono-num text-sm font-bold text-ink">{promo.code}</span>
                    <span aria-hidden="true" className="text-ink-muted">
                      ·
                    </span>
                    <span className="text-xs font-medium text-season">
                      {promo.discountType === 'percent'
                        ? `-${promo.discountValue}%`
                        : promo.discountType === 'free_addon'
                          ? `Tặng dịch vụ (-${formatVnd(promo.discountValue)})`
                          : `-${formatVnd(promo.discountValue)}`}
                    </span>
                    <span aria-hidden="true" className="text-ink-muted">
                      ·
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        promo.enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-muted'
                      }`}
                    >
                      {promo.enabled ? 'Đang bật' : 'Đang tắt'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-secondary">
                    {promo.label} · Đơn tối thiểu {formatVnd(promo.minOrder)}
                    {promo.expiresAt ? ` · Hạn ${promo.expiresAt}` : ''}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onUpsertPromo({ ...promo, enabled: !promo.enabled })}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                      promo.enabled
                        ? 'border-hairline bg-canvas text-ink'
                        : 'border-season bg-season'
                    }`}
                  >
                    {promo.enabled ? 'Tạm tắt' : 'Bật lại'}
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(promo)}
                    aria-label={`Sửa mã ${promo.code}`}
                    className="rounded-lg border border-hairline bg-canvas p-2 text-ink hover:bg-subtle"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (editingId === promo.id) {
                        resetForm();
                      }
                      onDeletePromo(promo.id);
                    }}
                    aria-label={`Xóa mã ${promo.code}`}
                    className="rounded-lg border border-hairline bg-canvas p-2 text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Reference: Built-in 7 Seasonal Promo Codes */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <h3 className="text-base font-semibold text-ink">
          Các mã ưu đãi gắn sẵn trong 7 mùa lễ
        </h3>
        <p className="mt-1 text-xs text-ink-secondary">
          Bạn có thể chỉnh sửa chi tiết ngày chạy và mức giảm của các mã này trong mục{' '}
          <strong>7 Mùa lễ &amp; Giao diện</strong>.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {campaigns
            .filter((c) => c.promoCode)
            .map((c) => (
              <div
                key={c.id}
                className="rounded-xl border border-hairline bg-canvas p-3.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono-num font-bold text-season">{c.promoCode}</span>
                  <span className="text-ink-muted">{c.shortName}</span>
                </div>
                <p className="mt-1 text-ink-secondary">{c.promoLabel}</p>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
