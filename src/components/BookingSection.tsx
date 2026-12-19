import { CalendarDays, Check, Copy, ExternalLink, Info, LocateFixed, MapPin, Minus, Plus, Sparkles, Tag } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { TIME_SLOTS } from '../data/catalog';
import {
  AN_GIANG_SHOOTING_SPOTS,
  QuizBudget,
  QuizGroupSize,
  QuizVibe,
  recommendPackageFromQuiz,
} from '../data/spotPresets';
import { BookingPrefillPayload } from '../types/ai';
import {
  AddonItem,
  BookedSlot,
  BookingRecord,
  CustomPromoCode,
  DateOverride,
  PackageCategory,
  PhotoPackage,
  ScheduleProfile,
  SeasonalCampaign,
  SiteContent,
  TimeSlotId,
} from '../types/studio';
import {
  extractReferralCodeFromSearch,
  sanitizeReferralCode,
} from '../utils/referral';
import {
  buildGoogleMapsPickerUrl,
  classifyDistanceTier,
  estimateRoadDistanceKm,
  formatCoordsLabel,
  isShortGoogleMapsUrl,
  LatLng,
  parseCoordsFromInput,
  STUDIO_COORDS,
} from '../utils/locationHelper';
import {
  calculateQuote,
  formatDateVi,
  formatVnd,
  generateBookingCode,
  generatePin,
  getTodayVnIso,
  getUpcomingDates,
  isValidVietnamesePhone,
  resolveDaySlots,
} from '../utils/studioLogic';

interface BookingSectionProps {
  packages: PhotoPackage[];
  addons: AddonItem[];
  customPromos: CustomPromoCode[];
  siteContent: SiteContent;
  activeCampaign: SeasonalCampaign;
  allCampaigns: SeasonalCampaign[];
  activeProfile: ScheduleProfile;
  dateOverrides: DateOverride[];
  bookedSlots: BookedSlot[];
  initialPackageId?: string;
  aiPrefill?: BookingPrefillPayload | null;
  categoryFocus?: { category: PackageCategory; nonce: number } | null;
  onCreateBooking: (booking: BookingRecord) => Promise<{ ok: boolean; error?: string }> | void;
  onOpenTermsModal: () => void;
}

const CATEGORY_ORDER: { id: PackageCategory; title: string; subtitle: string }[] = [
  {
    id: 'solo',
    title: '01. Solo & Portrait',
    subtitle: 'Chụp cá nhân · Đồng phục, tan học, áo dài, cafe, dạo phố',
  },
  {
    id: 'duo_squad',
    title: '02. Duo & Squad (2–4 người)',
    subtitle: 'Cặp đôi & nhóm bạn thân · Chụp chung và ảnh lẻ từng bạn',
  },
  {
    id: 'school_yearbook',
    title: '03. School & Yearbook',
    subtitle: 'Nhóm đông, sự kiện trường lớp, văn nghệ, kỷ yếu cấp 2 & 3',
  },
  {
    id: 'sport_action',
    title: '04. Sport & Action',
    subtitle: 'Cầu lông, bóng đá, bóng rổ, giải đấu trường học',
  },
  {
    id: 'photo_reels',
    title: '05. Photo + Reels Combo',
    subtitle: 'Chụp ảnh kết hợp quay dựng clip dọc TikTok / Reels',
  },
];

export function BookingSection({
  packages,
  addons,
  customPromos,
  siteContent,
  activeCampaign,
  allCampaigns,
  activeProfile,
  dateOverrides,
  bookedSlots,
  initialPackageId,
  aiPrefill,
  categoryFocus,
  onCreateBooking,
  onOpenTermsModal,
}: BookingSectionProps) {
  const visiblePackages = useMemo(
    () => packages.filter((p) => p.enabled !== false),
    [packages],
  );
  const visibleAddons = useMemo(() => addons.filter((a) => a.enabled !== false), [addons]);
  const activeCustomPromos = useMemo(
    () => customPromos.filter((p) => p.enabled),
    [customPromos],
  );

  const [categoryFilter, setCategoryFilter] = useState<'all' | PackageCategory>('all');
  const [quoteCopied, setQuoteCopied] = useState(false);
  const [quizOpen, setQuizOpen] = useState(false);
  const [quizGroup, setQuizGroup] = useState<QuizGroupSize>('solo');
  const [quizVibe, setQuizVibe] = useState<QuizVibe>('casual');
  const [quizBudget, setQuizBudget] = useState<QuizBudget>('mid');
  const [quizResultNote, setQuizResultNote] = useState<string | null>(null);

  const [selectedPkgId, setSelectedPkgId] = useState<string>(
    initialPackageId && visiblePackages.some((p) => p.id === initialPackageId)
      ? initialPackageId
      : activeCampaign.featuredPackageIds[0] || visiblePackages[0]?.id || 'solo-basic',
  );
  const [studentCount, setStudentCount] = useState<number>(25);
  const [selectedToggles, setSelectedToggles] = useState<string[]>([]);
  const [addonQuantities, setAddonQuantities] = useState<Record<string, number>>({});
  const [distanceTier, setDistanceTier] = useState<'none' | 'mid' | 'far'>('none');
  const [promoCodeInput, setPromoCodeInput] = useState<string>(activeCampaign.promoCode || '');

  useEffect(() => {
    setPromoCodeInput(activeCampaign.promoCode || '');
  }, [activeCampaign.id, activeCampaign.promoCode]);

  // Calendar state
  const upcomingDates = useMemo(() => getUpcomingDates(new Date(), 21), []);
  const firstAvailableDate = useMemo(() => {
    for (const dt of upcomingDates) {
      const slots = resolveDaySlots(dt, activeProfile, dateOverrides, bookedSlots);
      if (slots.some((s) => s.state === 'available')) return dt;
    }
    return upcomingDates[0];
  }, [upcomingDates, activeProfile, dateOverrides, bookedSlots]);

  const [selectedDate, setSelectedDate] = useState<string>(firstAvailableDate);
  const [selectedSlotId, setSelectedSlotId] = useState<TimeSlotId | ''>('');

  // Form fields
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [location, setLocation] = useState('');
  const [mapInput, setMapInput] = useState('');
  const [pinnedCoords, setPinnedCoords] = useState<LatLng | null>(null);
  const [detectedDistanceKm, setDetectedDistanceKm] = useState<number | null>(null);
  const [resolvingMap, setResolvingMap] = useState(false);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [spotTip, setSpotTip] = useState<{ bestTime: string; outfitTip: string } | null>(null);
  const [notes, setNotes] = useState('');
  const [referralCode, setReferralCode] = useState(() =>
    typeof window !== 'undefined' ? extractReferralCodeFromSearch(window.location.search) : '',
  );
  const [allowPortfolio, setAllowPortfolio] = useState(true);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const paymentMethod = 'vietqr' as const;
  const [formError, setFormError] = useState<string | null>(null);
  const [aiPrefillNotice, setAiPrefillNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!aiPrefill) return;
    if (aiPrefill.packageId && visiblePackages.some((p) => p.id === aiPrefill.packageId)) {
      setSelectedPkgId(aiPrefill.packageId);
    }
    if (typeof aiPrefill.studentCount === 'number' && aiPrefill.studentCount > 0) {
      setStudentCount(aiPrefill.studentCount);
    }
    if (aiPrefill.date && upcomingDates.includes(aiPrefill.date)) {
      setSelectedDate(aiPrefill.date);
    }
    if (aiPrefill.slotId) {
      setSelectedSlotId(aiPrefill.slotId);
    }
    if (aiPrefill.location) setLocation(aiPrefill.location);
    if (aiPrefill.customerName) setCustomerName(aiPrefill.customerName);
    if (aiPrefill.customerPhone) setCustomerPhone(aiPrefill.customerPhone);
    if (aiPrefill.promoCode) setPromoCodeInput(aiPrefill.promoCode);
    if (aiPrefill.notes) setNotes(aiPrefill.notes);
    setAiPrefillNotice('Trợ lý AI đã điền sẵn thông tin đặt lịch giúp bạn — kiểm tra lại và bấm xác nhận bên dưới.');
  }, [aiPrefill, upcomingDates, visiblePackages]);

  useEffect(() => {
    if (!categoryFocus) return;
    setCategoryFilter(categoryFocus.category);
    const firstInCat = visiblePackages.find((p) => p.category === categoryFocus.category);
    if (firstInCat) {
      setSelectedPkgId(firstInCat.id);
    }
  }, [categoryFocus, visiblePackages]);

  const selectedPkg: PhotoPackage =
    visiblePackages.find((p) => p.id === selectedPkgId) ?? visiblePackages[0] ?? packages[0];

  const quote = useMemo(
    () =>
      calculateQuote({
        pkg: selectedPkg,
        studentCount,
        selectedAddonToggles: selectedToggles,
        addonQuantities,
        distanceTier,
        promoCodeInput,
        activeCampaign,
        allCampaigns,
        customPromos,
        addons: visibleAddons,
      }),
    [
      selectedPkg,
      studentCount,
      selectedToggles,
      addonQuantities,
      distanceTier,
      promoCodeInput,
      activeCampaign,
      allCampaigns,
      customPromos,
      visibleAddons,
    ],
  );

  const daySlots = useMemo(
    () => resolveDaySlots(selectedDate, activeProfile, dateOverrides, bookedSlots),
    [selectedDate, activeProfile, dateOverrides, bookedSlots],
  );

  const toggleAddon = (id: string) => {
    setSelectedToggles((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const adjustAddonQty = (id: string, delta: number, maxQty = 20) => {
    setAddonQuantities((prev) => {
      const next = Math.max(0, Math.min(maxQty, (prev[id] ?? 0) + delta));
      return { ...prev, [id]: next };
    });
  };

  const handleApplySeasonalPromo = () => {
    if (activeCampaign.promoCode) {
      setPromoCodeInput(activeCampaign.promoCode);
      if (
        activeCampaign.discountType === 'free_addon' &&
        activeCampaign.freeAddonId &&
        !selectedToggles.includes(activeCampaign.freeAddonId)
      ) {
        setSelectedToggles((prev) => [...prev, activeCampaign.freeAddonId!]);
      }
    }
  };

  const applyResolvedCoordinates = (coords: LatLng, sourceNote?: string) => {
    const km = estimateRoadDistanceKm(coords);
    const tier = classifyDistanceTier(km);
    setPinnedCoords(coords);
    setDetectedDistanceKm(km);
    setDistanceTier(tier);
    const tierText =
      tier === 'none'
        ? 'Miễn phí di chuyển (< 7 km)'
        : tier === 'mid'
          ? 'Mức 7–12 km (+20.000đ)'
          : 'Mức > 12 km (+35.000đ)';
    setMapNotice(
      `${sourceNote ? `${sourceNote} · ` : ''}Cách Studio ~${km} km → Tự động chọn: ${tierText}.`,
    );
    if (!location.trim()) {
      setLocation(`Điểm hẹn Google Maps (${formatCoordsLabel(coords)})`);
    }
  };

  const applyPackageDefaultLocation = (pkg: PhotoPackage) => {
    const loc = pkg.defaultLocation?.trim() || '';
    const mapRaw = pkg.defaultMapUrl?.trim() || '';
    if (!loc && !mapRaw) return;

    const coords = parseCoordsFromInput(mapRaw) || parseCoordsFromInput(loc);
    if (loc) {
      setLocation(loc);
    } else if (coords) {
      setLocation(`Điểm hẹn Google Maps (${formatCoordsLabel(coords)})`);
    }

    if (coords) {
      setMapInput(formatCoordsLabel(coords));
      applyResolvedCoordinates(coords, `Địa điểm của gói ${pkg.name}`);
    } else if (mapRaw) {
      setMapInput(mapRaw);
    }
  };

  const handleMapInputChange = async (rawValue: string) => {
    setMapInput(rawValue);
    setMapNotice(null);
    const trimmed = rawValue.trim();
    if (!trimmed) {
      setPinnedCoords(null);
      setDetectedDistanceKm(null);
      return;
    }

    const direct = parseCoordsFromInput(trimmed);
    if (direct) {
      applyResolvedCoordinates(direct, `Đã nhận tọa độ ${formatCoordsLabel(direct)}`);
      return;
    }

    if (isShortGoogleMapsUrl(trimmed)) {
      setResolvingMap(true);
      try {
        const res = await fetch('/api/maps/resolve-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: trimmed }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          lat?: number;
          lng?: number;
          error?: string;
        };
        if (res.ok && data.ok && typeof data.lat === 'number' && typeof data.lng === 'number') {
          applyResolvedCoordinates(
            { lat: data.lat, lng: data.lng },
            'Đã tách tọa độ từ link Google Maps',
          );
        } else {
          setPinnedCoords(null);
          setDetectedDistanceKm(null);
          setMapNotice(
            data.error ||
              'Chưa đọc được link rút gọn. Hãy nhấn giữ điểm trên Google Maps rồi copy dãy số tọa độ dán vào đây nhé.',
          );
        }
      } catch {
        setMapNotice('Không kết nối được máy chủ để giải mã link rút gọn. Bạn có thể dán thẳng dãy số tọa độ.');
      } finally {
        setResolvingMap(false);
      }
    } else if (/^https?:\/\//i.test(trimmed)) {
      setPinnedCoords(null);
      setDetectedDistanceKm(null);
      setMapNotice(
        'Link chưa chứa tọa độ. Trên Google Maps, hãy nhấn giữ vào điểm muốn chụp rồi chạm dãy số tọa độ để sao chép dán vào đây.',
      );
    }
  };

  const handleUseCurrentGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setMapNotice('Trình duyệt không hỗ trợ lấy vị trí GPS. Hãy mở Google Maps để chép tọa độ.');
      return;
    }
    setResolvingMap(true);
    setMapNotice(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setResolvingMap(false);
        const coords: LatLng = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        const label = formatCoordsLabel(coords);
        setMapInput(label);
        applyResolvedCoordinates(coords, 'Đã lấy vị trí GPS hiện tại');
      },
      () => {
        setResolvingMap(false);
        setMapNotice(
          'Chưa được cấp quyền vị trí GPS. Bạn có thể bấm “Mở Google Maps” bên cạnh để lấy tọa độ dán vào.',
        );
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (siteContent.bookingPaused) {
      setFormError(
        siteContent.bookingPausedMessage ||
          'Studio hiện đang tạm ngưng nhận lịch mới. Vui lòng liên hệ Zalo.',
      );
      return;
    }

    if (!selectedSlotId) {
      setFormError('Vui lòng chọn một ca chụp còn trống trên lịch.');
      return;
    }

    const chosenSlot = daySlots.find((s) => s.slotId === selectedSlotId);
    if (!chosenSlot || chosenSlot.state !== 'available') {
      setFormError('Ca chụp bạn chọn hiện đã đầy hoặc trùng lịch học. Hãy chọn ca khác.');
      return;
    }

    if (customerName.trim().length < 2) {
      setFormError('Vui lòng nhập họ tên hoặc tên nhóm của bạn.');
      return;
    }

    if (selectedDate < getTodayVnIso()) {
      setFormError('Ngày chụp không được nằm trong quá khứ. Vui lòng chọn từ hôm nay trở đi.');
      return;
    }

    const cleanedPhone = customerPhone.replace(/[\s.-]+/g, '');
    if (!isValidVietnamesePhone(cleanedPhone)) {
      setFormError(
        'Vui lòng nhập số điện thoại / Zalo Việt Nam hợp lệ (VD: 09xx..., 03xx..., 08xx... gồm 10 số).',
      );
      return;
    }

    if (location.trim().length < 3) {
      setFormError('Vui lòng nhập địa điểm chụp dự kiến tại Châu Thành / Long Xuyên.');
      return;
    }

    if (!acceptedTerms) {
      setFormError('Bạn cần tích xác nhận đã đọc và đồng ý điều khoản đặt cọc & trả ảnh.');
      return;
    }

    const addonSummary: string[] = [];
    for (const addon of visibleAddons) {
      if (addon.type === 'toggle' && selectedToggles.includes(addon.id)) {
        addonSummary.push(`${addon.name} (+${formatVnd(addon.price)})`);
      } else if (addon.type === 'quantity' && (addonQuantities[addon.id] ?? 0) > 0) {
        const qty = addonQuantities[addon.id];
        addonSummary.push(`${addon.name} ×${qty} (+${formatVnd(qty * addon.price)})`);
      } else if (addon.type === 'distance' && distanceTier !== 'none') {
        addonSummary.push(
          distanceTier === 'mid'
            ? 'Di chuyển 7–12km (+20.000đ)'
            : 'Di chuyển >12km (+35.000đ)',
        );
      }
    }

    const slotDef = TIME_SLOTS.find((s) => s.id === selectedSlotId);
    const peopleCount = selectedPkg.isPerStudent
      ? studentCount
      : selectedPkg.id === 'duo-pack'
        ? 2
        : selectedPkg.id === 'squad-trio'
          ? 3
          : selectedPkg.id === 'squad-max'
            ? 4
            : selectedPkg.id === 'group-mini'
              ? 6
              : 1 + (addonQuantities['extra-person'] ?? 0);

    const cleanedLocation = location.trim();
    const locationHasCoords = Boolean(parseCoordsFromInput(cleanedLocation));
    const finalLocation =
      pinnedCoords && !locationHasCoords
        ? `${cleanedLocation} (GPS: ${formatCoordsLabel(pinnedCoords)})`
        : cleanedLocation;

    const cleanedRef = sanitizeReferralCode(referralCode);
    const mergedNotes = [
      notes.trim(),
      cleanedRef ? `[Mã giới thiệu bạn bè: ${cleanedRef}]` : '',
    ]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 500);

    const newBooking: BookingRecord = {
      bookingCode: generateBookingCode(),
      ownerUid: 'guest-local',
      customerName: customerName.trim(),
      customerPhone: cleanedPhone,
      location: finalLocation,
      date: selectedDate,
      slotId: selectedSlotId,
      slotLabel: slotDef ? `${slotDef.label} · ${slotDef.timeRange}` : selectedSlotId,
      packageId: selectedPkg.id,
      packageName: selectedPkg.isPerStudent
        ? `${selectedPkg.name} (${studentCount} bạn)`
        : selectedPkg.name,
      addonSummary,
      promoCode: quote.appliedPromoCode || '',
      discountAmount: quote.discountAmount,
      seasonId: activeCampaign.id,
      peopleCount,
      notes: mergedNotes,
      paymentMethod,
      bankRef: '',
      totalAmount: quote.totalAmount,
      depositAmount: quote.depositAmount,
      paidAmount: 0,
      status: 'pending',
      allowPortfolio,
      galleryPin: generatePin(),
      retouchQuota: quote.totalRetouchQuota,
      createdAtIso: new Date().toISOString(),
    };

    const result = await onCreateBooking(newBooking);
    if (result && !result.ok) {
      setFormError(result.error || 'Không thể tạo đơn đặt lịch. Vui lòng thử lại.');
    }
  };

  return (
    <section id="pricing" className="border-t border-hairline py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Header & Seasonal Offer Notice */}
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <p className="font-mono-num text-xs text-season">
              02. Official Price List · {activeCampaign.shortName}
            </p>
            <h2 className="mt-2 font-editorial text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              {siteContent.pricingHeading?.trim() || `Bảng giá ${visiblePackages.length} gói chụp`}
            </h2>
          </div>

          {activeCampaign.promoCode && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-season/30 bg-season-soft px-4 py-3">
              <Tag className="h-4 w-4 shrink-0 text-season" />
              <div className="text-xs">
                <span className="font-semibold text-ink">{activeCampaign.promoLabel}</span>
                <span className="mx-2 text-ink-muted">·</span>
                <span className="font-mono-num font-bold text-season">
                  {activeCampaign.promoCode}
                </span>
              </div>
              <button
                type="button"
                onClick={handleApplySeasonalPromo}
                className="shrink-0 whitespace-nowrap rounded-lg bg-season px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
              >
                Áp mã ngay
              </button>
            </div>
          )}
        </div>

        {/* Interactive Package Category Filter Bar */}
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
          <div
            role="tablist"
            aria-label="Lọc bảng giá theo nhóm gói"
            className="flex flex-wrap items-center gap-1 rounded-xl bg-subtle p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={categoryFilter === 'all'}
              onClick={() => setCategoryFilter('all')}
              className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                categoryFilter === 'all'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Tất cả ({visiblePackages.length})
            </button>
            {CATEGORY_ORDER.map((group) => {
              const count = visiblePackages.filter((p) => p.category === group.id).length;
              if (count === 0) return null;
              const shortLabel = group.title.replace(/^\d+\.\s*/, '').split('(')[0].trim();
              const active = categoryFilter === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategoryFilter(group.id)}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    active ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {shortLabel}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setQuizOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-season/40 bg-season-soft px-3 py-1.5 text-xs font-semibold text-season transition-colors hover:opacity-90"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {quizOpen ? 'Ẩn gợi ý nhanh' : 'Gợi ý gói trong 15 giây'}
            </button>
            <a
              href="#booking"
              className="font-mono-num shrink-0 whitespace-nowrap text-xs font-semibold text-season underline underline-offset-4 hover:opacity-80"
            >
              Đi tới chọn ngày &amp; đặt lịch →
            </a>
          </div>
        </div>

        {/* 15-Second Smart Package Recommender Quiz */}
        {quizOpen && (
          <div className="mt-5 rounded-2xl border border-season/30 bg-surface p-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              <div>
                <p className="text-xs font-semibold text-ink">1. Đi mấy người?</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(
                    [
                      ['solo', '1 mình'],
                      ['duo_squad', '2–4 bạn'],
                      ['class', 'Nhóm / Lớp'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setQuizGroup(val)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                        quizGroup === val
                          ? 'bg-season text-[var(--accent-on)]'
                          : 'border border-hairline bg-canvas text-ink-secondary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-ink">2. Chụp dịp gì?</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(
                    [
                      ['casual', 'Ngoại cảnh / Áo dài'],
                      ['night_reels', 'Phố đêm / Reels'],
                      ['sport', 'Thể thao'],
                      ['yearbook', 'Kỷ yếu'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setQuizVibe(val)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                        quizVibe === val
                          ? 'bg-season text-[var(--accent-on)]'
                          : 'border border-hairline bg-canvas text-ink-secondary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-ink">3. Ngân sách?</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(
                    [
                      ['low', 'Tiết kiệm'],
                      ['mid', 'Cân bằng'],
                      ['high', 'Chụp kỹ'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setQuizBudget(val)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                        quizBudget === val
                          ? 'bg-season text-[var(--accent-on)]'
                          : 'border border-hairline bg-canvas text-ink-secondary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const rec = recommendPackageFromQuiz(quizGroup, quizVibe, quizBudget);
                    const matched = visiblePackages.find((p) => p.id === rec.packageId);
                    if (matched) {
                      setSelectedPkgId(matched.id);
                      applyPackageDefaultLocation(matched);
                      setCategoryFilter('all');
                      setQuizResultNote(
                        `Gợi ý cho bạn: ${matched.name} (${formatVnd(matched.price)}) — ${rec.reason}`,
                      );
                    }
                  }}
                  className="rounded-xl bg-season px-4 py-2.5 text-xs font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90"
                >
                  Chọn gói phù hợp ngay
                </button>
              </div>
            </div>
            {quizResultNote && (
              <p role="status" className="mt-3 text-xs font-semibold text-season">
                {quizResultNote}
              </p>
            )}
          </div>
        )}

        {/* 13 Official Packages grouped cleanly */}
        <div className="mt-8 space-y-10">
          {CATEGORY_ORDER.filter(
            (group) => categoryFilter === 'all' || group.id === categoryFilter,
          ).map((group) => {
            const items = visiblePackages.filter((p) => p.category === group.id);
            if (items.length === 0) return null;
            return (
              <div key={group.id}>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline pb-2">
                  <h3 className="text-base font-semibold text-ink">{group.title}</h3>
                  <p className="text-xs text-ink-muted">{group.subtitle}</p>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {items.map((pkg) => {
                    const isSelected = pkg.id === selectedPkgId;
                    const isSeasonalPick = activeCampaign.featuredPackageIds.includes(pkg.id);

                    return (
                      <button
                        key={pkg.id}
                        type="button"
                        onClick={() => {
                          setSelectedPkgId(pkg.id);
                          applyPackageDefaultLocation(pkg);
                        }}
                        aria-pressed={isSelected}
                        className={`flex flex-col justify-between rounded-2xl border p-5 text-left transition-all ${
                          isSelected
                            ? 'border-season bg-surface ring-1 ring-inset'
                            : 'border-hairline bg-surface hover:border-strong/40'
                        }`}
                        style={
                          isSelected
                            ? { boxShadow: '0 1px 0 0 var(--accent-season)' }
                            : undefined
                        }
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-ink-muted">
                                <span>{pkg.duration}</span>
                                <span aria-hidden="true">·</span>
                                <span>Retouch {pkg.retouchCount} tấm</span>
                                {isSeasonalPick && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-semibold text-season">
                                      Gợi ý {activeCampaign.shortName}
                                    </span>
                                  </>
                                )}
                              </div>
                              <h4 className="mt-1 text-base font-semibold text-ink">
                                {pkg.name}
                                {pkg.badge ? ` — ${pkg.badge}` : ''}
                              </h4>
                            </div>
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                isSelected
                                  ? 'border-season bg-season'
                                  : 'border-hairline bg-transparent'
                              }`}
                            >
                              {isSelected && <Check className="h-3 w-3" />}
                            </span>
                          </div>
                          <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                            {pkg.description}
                          </p>
                          {(pkg.defaultLocation || pkg.defaultMapUrl) && (
                            <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-season-soft px-2.5 py-1 text-[11px] font-medium text-ink">
                              <MapPin className="h-3 w-3 shrink-0 text-season" />
                              <span className="truncate">
                                {pkg.defaultLocation?.trim() || 'Đã gắn sẵn điểm hẹn Google Maps'}
                              </span>
                            </p>
                          )}
                        </div>

                        <div className="mt-4 flex items-baseline justify-between border-t border-hairline pt-3">
                          <span className="font-mono-num text-lg font-bold text-ink">
                            {pkg.isPerStudent
                              ? `${formatVnd(pkg.price)}/bạn`
                              : formatVnd(pkg.price)}
                          </span>
                          <span className="text-xs text-ink-muted">
                            {pkg.isPerStudent ? 'Tối thiểu 250.000đ' : 'Full ảnh gốc lọc lỗi'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* 3-Step Booking Progress Indicator */}
        <div id="booking" className="mt-16 scroll-mt-24">
          <div className="mb-6 grid grid-cols-1 gap-3 rounded-2xl border border-hairline bg-surface p-4 sm:grid-cols-3">
            <div className="flex items-center gap-3">
              <span className="font-mono-num flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-season text-xs font-bold text-[var(--accent-on)]">
                01
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink">Chọn gói &amp; phụ phí</p>
                <p className="truncate text-[11px] text-ink-muted">{selectedPkg.name}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span
                className={`font-mono-num flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  selectedSlotId
                    ? 'bg-season text-[var(--accent-on)]'
                    : 'border border-hairline bg-canvas text-ink-muted'
                }`}
              >
                02
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink">Ngày &amp; ca chụp</p>
                <p className="truncate text-[11px] text-ink-muted">
                  {selectedSlotId
                    ? `${formatDateVi(selectedDate)} · ${TIME_SLOTS.find((s) => s.id === selectedSlotId)?.label ?? ''}`
                    : 'Chưa chọn khung giờ'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span
                className={`font-mono-num flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  customerName.trim().length >= 2 &&
                  customerPhone.trim().length >= 9 &&
                  acceptedTerms
                    ? 'bg-season text-[var(--accent-on)]'
                    : 'border border-hairline bg-canvas text-ink-muted'
                }`}
              >
                03
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink">Xác nhận &amp; VietQR</p>
                <p className="truncate font-mono-num text-[11px] text-ink-muted">
                  Cọc {formatVnd(quote.depositAmount)}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Interactive Quote Calculator + School-Year Calendar + Booking Form */}
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          {/* Left Column: Add-ons + Calendar + Form */}
          <form onSubmit={handleSubmit} className="space-y-8 lg:col-span-7">
            {/* Step 1: Customize Package & Add-ons */}
            <div className="ui-card border border-hairline bg-surface p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-lg font-semibold text-ink">
                  Bước 1. Tùy chỉnh dịch vụ thêm (Add-ons)
                </h3>
                <span className="font-mono-num text-xs text-ink-muted">
                  Đang chọn: {selectedPkg.name}
                </span>
              </div>

              {selectedPkg.isPerStudent && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-subtle p-4">
                  <div>
                    <p className="text-sm font-semibold text-ink">Sĩ số lớp chụp kỷ yếu</p>
                    <p className="text-xs text-ink-muted">
                      Từ 20 đến 45 bạn · 15.000đ/bạn (tối thiểu 250.000đ)
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setStudentCount((c) => Math.max(20, c - 1))}
                      aria-label="Giảm số lượng học sinh"
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-hairline bg-surface text-ink"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="font-mono-num w-12 text-center text-base font-bold text-ink">
                      {studentCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => setStudentCount((c) => Math.min(45, c + 1))}
                      aria-label="Tăng số lượng học sinh"
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-hairline bg-surface text-ink"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              <div className="mt-5 divide-y divide-[var(--border-hairline)]">
                {visibleAddons.map((addon) => {
                  if (addon.type === 'distance') {
                    return (
                      <div
                        key={addon.id}
                        className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                      >
                        <div>
                          <p className="text-sm font-medium text-ink">{addon.name}</p>
                          <p className="text-xs text-ink-muted">{addon.description}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1 rounded-lg bg-subtle p-1">
                          {(
                            [
                              { id: 'none', label: '< 7km (0đ)' },
                              { id: 'mid', label: '7–12km (+20k)' },
                              { id: 'far', label: '>12km (+35k)' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setDistanceTier(opt.id)}
                              className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                                distanceTier === opt.id
                                  ? 'bg-surface text-ink shadow-xs'
                                  : 'text-ink-secondary'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  }

                  if (addon.type === 'quantity') {
                    const qty = addonQuantities[addon.id] ?? 0;
                    return (
                      <div
                        key={addon.id}
                        className="flex items-center justify-between gap-4 py-3.5"
                      >
                        <div>
                          <p className="text-sm font-medium text-ink">
                            {addon.name}{' '}
                            <span className="font-mono-num text-xs text-ink-muted">
                              +{formatVnd(addon.price)} {addon.unitLabel}
                            </span>
                          </p>
                          <p className="text-xs text-ink-muted">{addon.description}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => adjustAddonQty(addon.id, -1, addon.maxQty)}
                            aria-label={`Giảm ${addon.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="font-mono-num w-6 text-center text-sm font-bold text-ink">
                            {qty}
                          </span>
                          <button
                            type="button"
                            onClick={() => adjustAddonQty(addon.id, 1, addon.maxQty)}
                            aria-label={`Tăng ${addon.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  }

                  const checked = selectedToggles.includes(addon.id);
                  return (
                    <label
                      key={addon.id}
                      className="flex cursor-pointer items-center justify-between gap-4 py-3.5"
                    >
                      <div>
                        <p className="text-sm font-medium text-ink">
                          {addon.name}{' '}
                          <span className="font-mono-num text-xs text-ink-muted">
                            +{formatVnd(addon.price)} {addon.unitLabel}
                          </span>
                        </p>
                        <p className="text-xs text-ink-muted">{addon.description}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleAddon(addon.id)}
                        className="h-5 w-5 shrink-0 accent-[var(--accent-season)]"
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Step 2: School-Year Dynamic Calendar */}
            <div className="rounded-2xl border border-hairline bg-surface p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-lg font-semibold text-ink">
                    <CalendarDays className="h-5 w-5 text-season" />
                    Bước 2. Chọn ngày &amp; ca chụp rảnh
                  </h3>
                  <p className="mt-1 text-xs text-ink-muted">
                    Lịch đang áp dụng: <strong className="text-ink">{activeProfile.name}</strong> (
                    {activeProfile.academicYear})
                  </p>
                </div>
              </div>

              {/* 21-Day Compact Date Selector Grid */}
              <div className="mt-5 grid grid-cols-3 gap-2 sm:grid-cols-7">
                {upcomingDates.map((dateStr) => {
                  const slots = resolveDaySlots(dateStr, activeProfile, dateOverrides, bookedSlots);
                  const openCount = slots.filter((s) => s.state === 'available').length;
                  const isSelected = dateStr === selectedDate;
                  const [y, m, d] = dateStr.split('-').map(Number);
                  const dt = new Date(y, m - 1, d);
                  const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
                  const dayNames = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

                  return (
                    <button
                      key={dateStr}
                      type="button"
                      onClick={() => {
                        setSelectedDate(dateStr);
                        setSelectedSlotId('');
                      }}
                      className={`flex flex-col items-center rounded-xl border px-2 py-2.5 text-center transition-colors ${
                        isSelected
                          ? 'border-season bg-season'
                          : openCount > 0
                            ? 'border-hairline bg-canvas text-ink hover:border-strong/50'
                            : 'border-hairline bg-subtle/60 text-ink-muted opacity-65'
                      }`}
                    >
                      <span
                        className={`text-[11px] font-medium ${
                          isSelected
                            ? 'opacity-90'
                            : isWeekend
                              ? 'font-semibold text-season'
                              : 'text-ink-muted'
                        }`}
                      >
                        {dayNames[dt.getDay()]}
                      </span>
                      <span className="font-mono-num mt-0.5 text-sm font-bold">
                        {String(d).padStart(2, '0')}/{String(m).padStart(2, '0')}
                      </span>
                      <span className="mt-0.5 text-[10px]">
                        {openCount > 0 ? `${openCount} ca` : 'Khóa'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Time slots for selected date */}
              <div className="mt-5">
                <p className="text-xs font-medium text-ink-secondary">
                  Khung giờ ngày <strong className="text-ink">{formatDateVi(selectedDate)}</strong>:
                </p>
                <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {daySlots.map((slot) => {
                    const available = slot.state === 'available';
                    const active = selectedSlotId === slot.slotId;
                    return (
                      <button
                        key={slot.slotId}
                        type="button"
                        disabled={!available}
                        onClick={() => setSelectedSlotId(slot.slotId)}
                        className={`rounded-xl border p-3.5 text-left transition-colors ${
                          active
                            ? 'border-season bg-season'
                            : available
                              ? 'border-hairline bg-canvas text-ink hover:border-strong/50'
                              : 'cursor-not-allowed border-hairline bg-subtle/70 text-ink-muted'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold">{slot.label}</span>
                          <span className="font-mono-num text-[11px]">
                            {slot.state === 'available'
                              ? 'Trống'
                              : slot.state === 'booked'
                                ? 'Đã đặt'
                                : 'Khóa'}
                          </span>
                        </div>
                        <p className="font-mono-num mt-1 text-xs opacity-80">{slot.timeRange}</p>
                        {slot.reason && (
                          <p className="mt-1 text-[11px] opacity-75">{slot.reason}</p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Step 3: Customer Info, Privacy & Terms */}
            <div className="rounded-2xl border border-hairline bg-surface p-6">
              <h3 className="text-lg font-semibold text-ink">
                Bước 3. Thông tin liên hệ &amp; Thỏa thuận
              </h3>

              {aiPrefillNotice && (
                <div
                  role="status"
                  className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-season/40 bg-season-soft px-3.5 py-2.5 text-xs text-ink"
                >
                  <span>{aiPrefillNotice}</span>
                  <button
                    type="button"
                    onClick={() => setAiPrefillNotice(null)}
                    className="shrink-0 font-semibold text-season hover:underline"
                  >
                    Đã hiểu
                  </button>
                </div>
              )}

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="booking-name"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Họ tên / Tên lớp hoặc nhóm *
                  </label>
                  <input
                    id="booking-name"
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="VD: Nguyễn Minh Anh (11A3)"
                    className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-season focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="booking-phone"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Số điện thoại / Zalo *
                  </label>
                  <input
                    id="booking-phone"
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="VD: 0942035977"
                    className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-season focus:outline-none"
                  />
                </div>
              </div>

              <div className="mt-4">
                <label
                  htmlFor="booking-location"
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Địa điểm chụp dự kiến (Châu Thành / Long Xuyên) *
                </label>
                <input
                  id="booking-location"
                  type="text"
                  required
                  value={location}
                  onChange={(e) => {
                    const val = e.target.value;
                    setLocation(val);
                    const inlineCoords = parseCoordsFromInput(val);
                    if (inlineCoords) {
                      setMapInput(formatCoordsLabel(inlineCoords));
                      applyResolvedCoordinates(inlineCoords, 'Đã nhận tọa độ trong địa điểm');
                    }
                  }}
                  placeholder="VD: Cổng trường THPT Châu Thành, hoặc quán cafe ở Long Xuyên"
                  className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-season focus:outline-none"
                />

                {/* 1-Tap Popular Shooting Spots in Chau Thanh & Long Xuyen */}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-ink-muted">Gợi ý điểm đẹp:</span>
                  {AN_GIANG_SHOOTING_SPOTS.map((spot) => (
                    <button
                      key={spot.id}
                      type="button"
                      onClick={() => {
                        setLocation(spot.name);
                        setMapInput(formatCoordsLabel(spot.coords));
                        applyResolvedCoordinates(spot.coords, `Đã chọn ${spot.area}`);
                        setSpotTip({ bestTime: spot.bestTime, outfitTip: spot.outfitTip });
                      }}
                      className="rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-season hover:text-ink"
                    >
                      {spot.name}
                    </button>
                  ))}
                </div>
                {spotTip && (
                  <p className="mt-1.5 rounded-lg bg-season-soft px-3 py-1.5 text-[11px] text-ink">
                    <strong>Mẹo góc chụp:</strong> Giờ đẹp {spotTip.bestTime} · Trang phục:{' '}
                    {spotTip.outfitTip}.
                  </p>
                )}

                {/* Google Maps Coordinate Pin & Auto-Distance Helper */}
                <div className="mt-2.5 rounded-xl border border-hairline bg-canvas p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <MapPin className="h-3.5 w-3.5 text-season" />
                      Ghim tọa độ Google Maps &amp; Tự đo khoảng cách (tùy chọn)
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <a
                        href={buildGoogleMapsPickerUrl(STUDIO_COORDS)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-subtle"
                      >
                        <ExternalLink className="h-3 w-3 text-season" />
                        Mở Google Maps
                      </a>
                      <button
                        type="button"
                        disabled={resolvingMap}
                        onClick={handleUseCurrentGps}
                        className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-subtle disabled:opacity-50"
                      >
                        <LocateFixed className="h-3 w-3 text-season" />
                        Lấy vị trí hiện tại
                      </button>
                    </div>
                  </div>

                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-secondary">
                    Mở Google Maps → <strong>nhấn giữ</strong> vào điểm muốn chụp (hoặc chuột phải
                    trên máy tính) → chạm vào dãy số tọa độ (VD:{' '}
                    <code className="font-mono-num rounded bg-subtle px-1 py-0.5 text-[10px]">
                      10.464109, 105.326460
                    </code>
                    ) để sao chép và dán vào ô dưới (hoặc dán link Chia sẻ).
                  </p>

                  <input
                    id="booking-map-coords"
                    type="text"
                    value={mapInput}
                    onChange={(e) => void handleMapInputChange(e.target.value)}
                    placeholder="Dán tọa độ (VD: 10.464109, 105.326460) hoặc link Google Maps..."
                    aria-label="Dán tọa độ hoặc link Google Maps"
                    className="font-mono-num mt-2 w-full rounded-lg border border-hairline bg-surface px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-season focus:outline-none"
                  />

                  {resolvingMap && (
                    <p className="mt-1.5 text-[11px] text-ink-muted">
                      Đang xác định tọa độ &amp; đo khoảng cách từ Studio...
                    </p>
                  )}

                  {mapNotice && (
                    <p
                      role="status"
                      className={`mt-1.5 text-[11px] font-medium ${
                        pinnedCoords && detectedDistanceKm !== null
                          ? 'text-emerald-800'
                          : 'text-amber-800'
                      }`}
                    >
                      {mapNotice}
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-4">
                <label
                  htmlFor="booking-notes"
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Ghi chú concept / trang phục (tùy chọn)
                </label>
                <textarea
                  id="booking-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="VD: Chụp áo dài đỏ, thích tone film ấm nhẹ..."
                  className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-season focus:outline-none"
                />
              </div>

              <div className="mt-4">
                <label
                  htmlFor="booking-referral"
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Mã giới thiệu từ bạn bè (tùy chọn — nhận ưu đãi/tặng ảnh)
                </label>
                <input
                  id="booking-referral"
                  type="text"
                  value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                  placeholder="VD: REF-NS261201"
                  className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm uppercase text-ink placeholder:text-ink-muted focus:border-season focus:outline-none"
                />
                {referralCode.trim().length > 0 && (
                  <p className="mt-1 text-[11px] font-medium text-emerald-700">
                    ✓ Đã ghi nhận mã giới thiệu <strong className="font-mono-num">{sanitizeReferralCode(referralCode)}</strong> vào đơn của bạn!
                  </p>
                )}
              </div>

              {/* Single Payment Method: VietQR */}
              <div className="mt-5">
                <p className="text-xs font-medium text-ink-secondary">Hình thức thanh toán cọc:</p>
                <div className="mt-2 rounded-xl border border-season bg-season-soft p-3.5 text-left text-ink">
                  <p className="text-sm font-semibold text-ink">Thanh toán QR (VietQR)</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Sinh mã QR tự động, khóa lịch ngay và tải PDF thỏa thuận.
                  </p>
                </div>
              </div>

              {/* Privacy & Terms */}
              <div className="mt-5 space-y-3 border-t border-hairline pt-4">
                <label className="flex cursor-pointer items-start gap-3 text-xs text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={allowPortfolio}
                    onChange={(e) => setAllowPortfolio(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-season)]"
                  />
                  <span>
                    <strong className="text-ink">Cho phép Nostaldern đăng làm Portfolio</strong>{' '}
                    (Bỏ tích nếu bạn muốn giữ ảnh riêng tư tuyệt đối, không đăng công khai).
                  </span>
                </label>

                <div className="space-y-1.5">
                  <label className="flex cursor-pointer items-start gap-3 text-xs text-ink-secondary">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => setAcceptedTerms(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-season)]"
                    />
                    <span>{siteContent.bookingTermsNote} *</span>
                  </label>
                  <button
                    type="button"
                    onClick={onOpenTermsModal}
                    className="ml-7 text-xs font-semibold text-season underline underline-offset-4 hover:opacity-80"
                  >
                    Xem chi tiết Điều khoản &amp; Minh bạch về thợ chụp
                  </button>
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="mt-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
                >
                  {formError}
                </div>
              )}

              {siteContent.bookingPaused ? (
                <div
                  role="status"
                  className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950"
                >
                  <p className="font-semibold">Tạm ngưng nhận lịch online</p>
                  <p className="mt-1">
                    {siteContent.bookingPausedMessage ||
                      'Studio đang tạm ngưng nhận đặt lịch mới. Vui lòng liên hệ Zalo để được hỗ trợ.'}
                  </p>
                </div>
              ) : (
                <button
                  type="submit"
                  className="mt-6 w-full rounded-xl bg-season px-6 py-3.5 text-sm font-semibold transition-opacity hover:opacity-90"
                >
                  Tạo đơn đặt lịch &amp; Mở mã VietQR ({formatVnd(quote.depositAmount)})
                </button>
              )}
            </div>
          </form>

          {/* Right Sticky Column: Live Quote Summary */}
          <aside className="lg:sticky lg:top-24 lg:col-span-5">
            <div className="rounded-2xl border border-strong/20 bg-surface p-6">
              <div className="flex items-baseline justify-between border-b border-hairline pb-4">
                <div>
                  <p className="font-mono-num text-xs text-season">Báo giá tạm tính</p>
                  <h3 className="mt-1 text-xl font-bold text-ink">{selectedPkg.name}</h3>
                </div>
                <span className="font-mono-num text-xs text-ink-muted">
                  {quote.totalRetouchQuota} ảnh retouch
                </span>
              </div>

              {/* Promo Code Input */}
              <div className="mt-4">
                <label
                  htmlFor="promo-code-input"
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Mã khuyến mãi mùa lễ
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="promo-code-input"
                    type="text"
                    value={promoCodeInput}
                    onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                    placeholder={activeCampaign.promoCode || 'Nhập mã ưu đãi (VD: TET2026)'}
                    className="font-mono-num flex-1 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-bold uppercase text-ink placeholder:font-normal placeholder:normal-case placeholder:text-ink-muted"
                  />
                  {activeCampaign.promoCode && promoCodeInput !== activeCampaign.promoCode && (
                    <button
                      type="button"
                      onClick={handleApplySeasonalPromo}
                      className="shrink-0 whitespace-nowrap rounded-xl border border-season px-3 py-2 text-xs font-semibold text-season hover:bg-season-soft"
                    >
                      Dùng {activeCampaign.promoCode}
                    </button>
                  )}
                </div>
                {activeCustomPromos.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-ink-muted">Mã đang mở:</span>
                    {activeCustomPromos.slice(0, 4).map((cp) => (
                      <button
                        key={cp.id}
                        type="button"
                        onClick={() => {
                          setPromoCodeInput(cp.code);
                          if (
                            cp.discountType === 'free_addon' &&
                            cp.freeAddonId &&
                            !selectedToggles.includes(cp.freeAddonId)
                          ) {
                            setSelectedToggles((prev) => [...prev, cp.freeAddonId!]);
                          }
                        }}
                        className={`rounded-md border px-2 py-0.5 font-mono-num text-[11px] font-bold transition-colors ${
                          promoCodeInput.toUpperCase() === cp.code.toUpperCase()
                            ? 'border-season bg-season-soft text-season'
                            : 'border-hairline bg-canvas text-ink hover:border-season'
                        }`}
                      >
                        {cp.code}
                      </button>
                    ))}
                  </div>
                )}
                {quote.appliedPromoCode && (
                  <p className="mt-1.5 text-xs font-medium text-season">
                    Đã áp dụng: {quote.appliedPromoCode} — {quote.appliedPromoLabel}
                  </p>
                )}
                {promoCodeInput.trim() && !quote.appliedPromoCode && (
                  <p className="mt-1.5 text-xs text-ink-muted">
                    Mã chưa khớp hoặc đơn chưa đủ mức tối thiểu để áp dụng.
                  </p>
                )}
              </div>

              {/* Line Items */}
              <dl className="mt-5 space-y-2.5 border-t border-hairline pt-4 text-sm">
                <div className="flex items-center justify-between">
                  <dt className="text-ink-secondary">Giá gói cơ bản</dt>
                  <dd className="font-mono-num font-semibold text-ink">
                    {formatVnd(quote.basePrice)}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-ink-secondary">Dịch vụ thêm (Add-ons)</dt>
                  <dd className="font-mono-num font-semibold text-ink">
                    +{formatVnd(quote.addonsTotal)}
                  </dd>
                </div>
                {quote.discountAmount > 0 && (
                  <div className="flex items-center justify-between text-season">
                    <dt>Ưu đãi ({quote.appliedPromoCode})</dt>
                    <dd className="font-mono-num font-bold">
                      -{formatVnd(quote.discountAmount)}
                    </dd>
                  </div>
                )}
                {quote.freeAddonName && quote.discountAmount === 0 && (
                  <div className="flex items-center justify-between text-xs text-season">
                    <dt>Quà tặng mùa lễ</dt>
                    <dd className="font-semibold">Tặng {quote.freeAddonName}</dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between border-t border-hairline pt-3">
                  <dt className="font-semibold text-ink">Tổng chi phí dự kiến</dt>
                  <dd className="font-mono-num text-2xl font-bold text-ink">
                    {formatVnd(quote.totalAmount)}
                  </dd>
                </div>
              </dl>

              {/* Deposit Box */}
              <div className="mt-4 rounded-xl bg-subtle p-4">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-semibold text-ink">Tiền cọc giữ lịch ngay</span>
                  <span className="font-mono-num text-lg font-bold text-season">
                    {formatVnd(quote.depositAmount)}
                  </span>
                </div>
                <div className="mt-1 flex items-baseline justify-between text-xs text-ink-muted">
                  <span>Phần còn lại thanh toán khi nhận ảnh</span>
                  <span className="font-mono-num font-medium text-ink">
                    {formatVnd(quote.remainingAmount)}
                  </span>
                </div>
                <p className="mt-2 border-t border-hairline pt-2 text-[11px] text-ink-muted">
                  Quy tắc: Đơn &lt; 120.000đ cọc 20.000đ · Đơn ≥ 120.000đ cọc 30% làm tròn nghìn.
                </p>
              </div>

              {quote.upsellHint && (
                <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-hairline bg-canvas p-3.5 text-xs text-ink-secondary">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-season" />
                  <span>{quote.upsellHint}</span>
                </div>
              )}

              {/* Selected Schedule Recap + Copy Quote for Group Share */}
              <div className="mt-4 border-t border-hairline pt-4 text-xs text-ink-secondary">
                <div className="flex justify-between">
                  <span>Ngày chụp chọn:</span>
                  <span className="font-mono-num font-semibold text-ink">
                    {formatDateVi(selectedDate)}
                  </span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>Ca chụp:</span>
                  <span className="font-medium text-ink">
                    {selectedSlotId
                      ? TIME_SLOTS.find((s) => s.id === selectedSlotId)?.label
                      : 'Chưa chọn ca'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const slotText = selectedSlotId
                      ? TIME_SLOTS.find((s) => s.id === selectedSlotId)?.label ?? selectedSlotId
                      : 'Chưa chọn ca';
                    const summaryText = [
                      `Báo giá chụp ảnh ${siteContent.brandName}`,
                      `- Gói: ${selectedPkg.isPerStudent ? `${selectedPkg.name} (${studentCount} bạn)` : selectedPkg.name}`,
                      `- Tổng dự kiến: ${formatVnd(quote.totalAmount)} (Cọc giữ lịch: ${formatVnd(quote.depositAmount)})`,
                      `- Định mức hậu kỳ: ${quote.totalRetouchQuota} tấm retouch + full ảnh gốc lọc lỗi`,
                      `- Lịch dự kiến: ${formatDateVi(selectedDate)} · ${slotText}`,
                      quote.appliedPromoCode ? `- Mã ưu đãi: ${quote.appliedPromoCode}` : '',
                    ]
                      .filter(Boolean)
                      .join('\n');
                    void navigator.clipboard
                      ?.writeText(summaryText)
                      .then(() => {
                        setQuoteCopied(true);
                        window.setTimeout(() => setQuoteCopied(false), 2000);
                      })
                      .catch(() => {});
                  }}
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
                >
                  {quoteCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-season" />
                      Đã sao chép báo giá gửi nhóm bạn!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-season" />
                      Sao chép báo giá gửi bạn bè / lớp
                    </>
                  )}
                </button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
