import { ExternalLink, MapPin, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ADDONS as DEFAULT_ADDONS, PACKAGES as DEFAULT_PACKAGES } from '../../data/catalog';
import { AddonItem, PackageCategory, PhotoPackage } from '../../types/studio';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsPickerUrl,
  estimateRoadDistanceKm,
  formatCoordsLabel,
  isShortGoogleMapsUrl,
  parseCoordsFromInput,
  STUDIO_COORDS,
} from '../../utils/locationHelper';
import { sanitizeExternalHref } from '../../utils/mediaHelper';
import { formatVnd } from '../../utils/studioLogic';

interface AdminPricingPanelProps {
  packages: PhotoPackage[];
  addons: AddonItem[];
  onUpsertPackage: (pkg: PhotoPackage) => void;
  onDeletePackage: (id: string) => void;
  onResetPackages: () => void;
  onUpdateAddons: (next: AddonItem[]) => void;
}

const CATEGORIES: { id: PackageCategory; label: string }[] = [
  { id: 'solo', label: '01. Solo & Portrait' },
  { id: 'duo_squad', label: '02. Duo & Squad (2–4 người)' },
  { id: 'school_yearbook', label: '03. School & Yearbook' },
  { id: 'sport_action', label: '04. Sport & Action' },
  { id: 'photo_reels', label: '05. Photo + Reels Combo' },
];

export function AdminPricingPanel({
  packages,
  addons,
  onUpsertPackage,
  onDeletePackage,
  onResetPackages,
  onUpdateAddons,
}: AdminPricingPanelProps) {
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<PackageCategory>('solo');
  const [newPrice, setNewPrice] = useState(89000);
  const [newDuration, setNewDuration] = useState('45 phút');
  const [newRetouch, setNewRetouch] = useState(8);
  const [newDesc, setNewDesc] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newMapUrl, setNewMapUrl] = useState('');
  const [selectedPkgId, setSelectedPkgId] = useState(packages[0]?.id || '');

  const editingPkg = packages.find((p) => p.id === selectedPkgId) ?? packages[0];

  const renderLocationHint = (locName?: string, mapRaw?: string) => {
    const coords = parseCoordsFromInput(mapRaw) || parseCoordsFromInput(locName);
    const shortUrl = isShortGoogleMapsUrl(mapRaw) || isShortGoogleMapsUrl(locName);
    if (coords) {
      const km = estimateRoadDistanceKm(coords);
      return (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-emerald-700 dark:text-emerald-400">
          <span>
            ✓ Đã nhận tọa độ <span className="font-mono-num">{formatCoordsLabel(coords)}</span> (~{km} km từ studio)
          </span>
          <a
            href={buildGoogleMapsDirectionsUrl(coords)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold underline"
          >
            Xem Maps <ExternalLink className="h-3 w-3" />
          </a>
        </p>
      );
    }
    if (shortUrl) {
      const safe = sanitizeExternalHref(mapRaw || locName || '');
      return (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-ink-secondary">
          <span>✓ Đã lưu link rút gọn Google Maps (khách sẽ bấm mở để lấy tọa độ chi tiết).</span>
          {safe && (
            <a
              href={safe}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-season underline"
            >
              Mở link <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </p>
      );
    }
    return null;
  };

  const handleAddPackage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const cat = CATEGORIES.find((c) => c.id === newCategory) ?? CATEGORIES[0];
    const id = `pkg-${Date.now()}`;
    const trimmedLoc = newLocation.trim();
    const trimmedMap = newMapUrl.trim();
    onUpsertPackage({
      id,
      category: newCategory,
      categoryLabel: cat.label,
      name: newName.trim(),
      duration: newDuration.trim() || '45 phút',
      retouchCount: Math.min(200, Math.max(0, Math.round(Number(newRetouch) || 0))),
      price: Math.min(50_000_000, Math.max(0, Math.round(Number(newPrice) || 0))),
      description: newDesc.trim() || 'Full ảnh gốc lọc lỗi · Chụp tại Châu Thành / Long Xuyên',
      enabled: true,
      ...(trimmedLoc ? { defaultLocation: trimmedLoc } : {}),
      ...(trimmedMap ? { defaultMapUrl: trimmedMap } : {}),
    });
    setSelectedPkgId(id);
    setNewName('');
    setNewDesc('');
    setNewLocation('');
    setNewMapUrl('');
  };

  return (
    <div className="space-y-8">
      {/* 1. Package List & Quick Editor */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">
              1. Quản lý bảng giá các gói chụp ({packages.length} gói)
            </h2>
            <p className="mt-1 text-xs text-ink-secondary">
              Chọn bất kỳ gói nào để đổi giá tiền, thời lượng, số ảnh retouch hoặc ẩn/hiện ngoài
              Trang chủ.
            </p>
          </div>
          <button
            type="button"
            onClick={onResetPackages}
            className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs font-semibold text-ink hover:bg-subtle"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Khôi phục 13 gói chuẩn
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Package Selector List */}
          <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1 lg:col-span-5">
            {packages.map((pkg) => {
              const active = pkg.id === editingPkg?.id;
              const isEnabled = pkg.enabled !== false;
              return (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => setSelectedPkgId(pkg.id)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors ${
                    active
                      ? 'border-season bg-season-soft'
                      : 'border-hairline bg-canvas hover:border-strong/40'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">
                      {pkg.name} {!isEnabled && <span className="text-xs text-ink-muted">(Đã ẩn)</span>}
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-muted">
                      {pkg.categoryLabel} · {pkg.duration} · {pkg.retouchCount} ảnh
                    </p>
                  </div>
                  <span className="font-mono-num shrink-0 text-xs font-bold text-season">
                    {formatVnd(pkg.price)}
                    {pkg.isPerStudent ? '/bạn' : ''}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Selected Package Detail Editor */}
          {editingPkg && (
            <div className="space-y-4 rounded-xl border border-hairline bg-canvas p-5 lg:col-span-7">
              <div className="flex items-center justify-between gap-2 border-b border-hairline pb-3">
                <div>
                  <p className="font-mono-num text-[11px] text-season">Đang chỉnh gói</p>
                  <h3 className="text-base font-bold text-ink">{editingPkg.name}</h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onUpsertPackage({
                        ...editingPkg,
                        enabled: editingPkg.enabled === false,
                      })
                    }
                    className="rounded-lg border border-hairline bg-surface px-3 py-1.5 text-xs font-semibold text-ink"
                  >
                    {editingPkg.enabled === false ? 'Hiện gói này' : 'Tạm ẩn gói'}
                  </button>
                  {!DEFAULT_PACKAGES.some((d) => d.id === editingPkg.id) && (
                    <button
                      type="button"
                      onClick={() => onDeletePackage(editingPkg.id)}
                      aria-label={`Xóa gói ${editingPkg.name}`}
                      className="rounded-lg border border-hairline bg-surface p-1.5 text-red-700 dark:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="edit-pkg-name" className="block text-xs font-medium text-ink-secondary">
                    Tên gói chụp
                  </label>
                  <input
                    id="edit-pkg-name"
                    type="text"
                    value={editingPkg.name}
                    onChange={(e) => onUpsertPackage({ ...editingPkg, name: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-hairline bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="edit-pkg-price" className="block text-xs font-medium text-ink-secondary">
                    Giá gói (VNĐ) {editingPkg.isPerStudent ? '— tính theo /bạn' : ''}
                  </label>
                  <input
                    id="edit-pkg-price"
                    type="number"
                    step={1000}
                    min={0}
                    max={50000000}
                    value={editingPkg.price}
                    onChange={(e) =>
                      onUpsertPackage({
                        ...editingPkg,
                        price: Math.min(50_000_000, Math.max(0, Math.round(Number(e.target.value) || 0))),
                      })
                    }
                    className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-surface px-3 py-2 text-sm font-bold text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="edit-pkg-duration" className="block text-xs font-medium text-ink-secondary">
                    Thời lượng chụp
                  </label>
                  <input
                    id="edit-pkg-duration"
                    type="text"
                    value={editingPkg.duration}
                    onChange={(e) => onUpsertPackage({ ...editingPkg, duration: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-hairline bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="edit-pkg-retouch" className="block text-xs font-medium text-ink-secondary">
                    Số ảnh Retouch kèm gói
                  </label>
                  <input
                    id="edit-pkg-retouch"
                    type="number"
                    min={0}
                    max={200}
                    value={editingPkg.retouchCount}
                    onChange={(e) =>
                      onUpsertPackage({
                        ...editingPkg,
                        retouchCount: Math.min(200, Math.max(0, Math.round(Number(e.target.value) || 0))),
                      })
                    }
                    className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="edit-pkg-badge" className="block text-xs font-medium text-ink-secondary">
                    Nhãn nổi bật (VD: Best Seller, Hot Tết)
                  </label>
                  <input
                    id="edit-pkg-badge"
                    type="text"
                    value={editingPkg.badge || ''}
                    onChange={(e) => onUpsertPackage({ ...editingPkg, badge: e.target.value })}
                    placeholder="Để trống nếu không cần"
                    className="mt-1 w-full rounded-xl border border-hairline bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="edit-pkg-cat" className="block text-xs font-medium text-ink-secondary">
                    Nhóm gói
                  </label>
                  <select
                    id="edit-pkg-cat"
                    value={editingPkg.category}
                    onChange={(e) => {
                      const nextCat = e.target.value as PackageCategory;
                      const found = CATEGORIES.find((c) => c.id === nextCat) ?? CATEGORIES[0];
                      onUpsertPackage({
                        ...editingPkg,
                        category: nextCat,
                        categoryLabel: found.label,
                      });
                    }}
                    className="mt-1 w-full rounded-xl border border-hairline bg-surface px-3 py-2 text-sm text-ink"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="edit-pkg-desc" className="block text-xs font-medium text-ink-secondary">
                    Mô tả chi tiết gói
                  </label>
                  <textarea
                    id="edit-pkg-desc"
                    rows={2}
                    value={editingPkg.description}
                    onChange={(e) =>
                      onUpsertPackage({ ...editingPkg, description: e.target.value })
                    }
                    className="mt-1 w-full rounded-xl border border-hairline bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div className="sm:col-span-2 rounded-xl border border-hairline bg-surface p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <MapPin className="h-3.5 w-3.5 text-season" />
                      Địa điểm tích hợp sẵn (tùy chọn)
                    </span>
                    <a
                      href={buildGoogleMapsPickerUrl(STUDIO_COORDS)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-season hover:underline"
                    >
                      Mở Google Maps <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="edit-pkg-loc"
                        className="block text-[11px] font-medium text-ink-secondary"
                      >
                        Tên địa điểm gợi ý
                      </label>
                      <input
                        id="edit-pkg-loc"
                        type="text"
                        value={editingPkg.defaultLocation || ''}
                        onChange={(e) =>
                          onUpsertPackage({ ...editingPkg, defaultLocation: e.target.value })
                        }
                        placeholder="VD: Bờ hồ Nguyễn Du Long Xuyên"
                        className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs text-ink"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="edit-pkg-map"
                        className="block text-[11px] font-medium text-ink-secondary"
                      >
                        Link Google Maps hoặc tọa độ
                      </label>
                      <input
                        id="edit-pkg-map"
                        type="text"
                        value={editingPkg.defaultMapUrl || ''}
                        onChange={(e) =>
                          onUpsertPackage({ ...editingPkg, defaultMapUrl: e.target.value })
                        }
                        placeholder="VD: 10.386391, 105.435184 hoặc link maps"
                        className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs text-ink"
                      />
                    </div>
                  </div>
                  {renderLocationHint(editingPkg.defaultLocation, editingPkg.defaultMapUrl)}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. Add Custom Package */}
      <form
        onSubmit={handleAddPackage}
        className="rounded-2xl border border-hairline bg-surface p-6"
      >
        <h3 className="text-base font-semibold text-ink">2. Thêm gói chụp mới (Tự do)</h3>
        <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="new-pkg-name" className="block text-xs font-medium text-ink-secondary">
              Tên gói mới *
            </label>
            <input
              id="new-pkg-name"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="VD: Combo Áo Dài Tết 2 người"
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="new-pkg-cat" className="block text-xs font-medium text-ink-secondary">
              Nhóm gói
            </label>
            <select
              id="new-pkg-cat"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as PackageCategory)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="new-pkg-price" className="block text-xs font-medium text-ink-secondary">
              Giá (VNĐ)
            </label>
            <input
              id="new-pkg-price"
              type="number"
              step={1000}
              min={0}
              max={50000000}
              value={newPrice}
              onChange={(e) =>
                setNewPrice(Math.min(50_000_000, Math.max(0, Math.round(Number(e.target.value) || 0))))
              }
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="new-pkg-dur" className="block text-xs font-medium text-ink-secondary">
              Thời lượng
            </label>
            <input
              id="new-pkg-dur"
              type="text"
              value={newDuration}
              onChange={(e) => setNewDuration(e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="new-pkg-ret" className="block text-xs font-medium text-ink-secondary">
              Số ảnh Retouch
            </label>
            <input
              id="new-pkg-ret"
              type="number"
              min={0}
              max={200}
              value={newRetouch}
              onChange={(e) =>
                setNewRetouch(Math.min(200, Math.max(0, Math.round(Number(e.target.value) || 0))))
              }
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="new-pkg-desc" className="block text-xs font-medium text-ink-secondary">
              Mô tả ngắn
            </label>
            <input
              id="new-pkg-desc"
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Chụp tại phố hoa, tặng full ảnh gốc..."
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-hairline bg-canvas p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                <MapPin className="h-3.5 w-3.5 text-season" />
                Gắn sẵn địa điểm cho gói (tùy chọn — dán tên hoặc link Google Maps)
              </span>
              <a
                href={buildGoogleMapsPickerUrl(STUDIO_COORDS)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-season hover:underline"
              >
                Mở Google Maps <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="new-pkg-loc"
                  className="block text-[11px] font-medium text-ink-secondary"
                >
                  Tên địa điểm gợi ý
                </label>
                <input
                  id="new-pkg-loc"
                  type="text"
                  value={newLocation}
                  onChange={(e) => setNewLocation(e.target.value)}
                  placeholder="VD: Cafe sân vườn Châu Thành"
                  className="mt-1 w-full rounded-lg border border-hairline bg-surface px-3 py-2 text-xs text-ink"
                />
              </div>
              <div>
                <label
                  htmlFor="new-pkg-map"
                  className="block text-[11px] font-medium text-ink-secondary"
                >
                  Link Google Maps hoặc tọa độ
                </label>
                <input
                  id="new-pkg-map"
                  type="text"
                  value={newMapUrl}
                  onChange={(e) => setNewMapUrl(e.target.value)}
                  placeholder="VD: 10.464109, 105.326461 hoặc https://maps.app.goo.gl/..."
                  className="mt-1 w-full rounded-lg border border-hairline bg-surface px-3 py-2 text-xs text-ink"
                />
              </div>
            </div>
            {renderLocationHint(newLocation, newMapUrl)}
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-xl bg-season px-4 py-2.5 text-xs font-semibold"
          >
            <Plus className="h-4 w-4" />
            Thêm gói vào bảng giá
          </button>
        </div>
      </form>

      {/* 3. Edit 11 Add-ons */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-4">
          <div>
            <h3 className="text-base font-semibold text-ink">
              3. Chỉnh giá Dịch vụ thêm (Add-ons)
            </h3>
            <p className="mt-1 text-xs text-ink-secondary">
              Sửa giá hoặc tạm tắt từng Add-on — tự động cập nhật trong máy tính báo giá.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onUpdateAddons(DEFAULT_ADDONS)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-1.5 text-xs font-semibold text-ink"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Khôi phục Add-ons gốc
          </button>
        </div>

        <div className="mt-4 divide-y divide-[var(--border-hairline)]">
          {addons.map((addon) => (
            <div
              key={addon.id}
              className="grid grid-cols-1 items-center gap-3 py-3 sm:grid-cols-12"
            >
              <div className="sm:col-span-5">
                <p className="text-sm font-medium text-ink">{addon.name}</p>
                <p className="text-xs text-ink-muted">{addon.description}</p>
              </div>
              <div className="sm:col-span-4">
                {addon.type === 'distance' ? (
                  <span className="font-mono-num text-xs text-ink-muted">
                    7–12km (+20k) / &gt;12km (+35k)
                  </span>
                ) : (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step={1000}
                      min={0}
                      max={50000000}
                      aria-label={`Giá ${addon.name}`}
                      value={addon.price}
                      onChange={(e) => {
                        const val = Math.min(
                          50_000_000,
                          Math.max(0, Math.round(Number(e.target.value) || 0)),
                        );
                        onUpdateAddons(
                          addons.map((a) => (a.id === addon.id ? { ...a, price: val } : a)),
                        );
                      }}
                      className="font-mono-num w-28 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-bold text-ink"
                    />
                    <span className="text-xs text-ink-muted">{addon.unitLabel}</span>
                  </div>
                )}
              </div>
              <div className="flex justify-end sm:col-span-3">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateAddons(
                      addons.map((a) =>
                        a.id === addon.id ? { ...a, enabled: a.enabled === false } : a,
                      ),
                    )
                  }
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    addon.enabled !== false
                      ? 'border-hairline bg-canvas text-ink'
                      : 'border-season bg-season'
                  }`}
                >
                  {addon.enabled !== false ? 'Đang bật' : 'Đã ẩn'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
