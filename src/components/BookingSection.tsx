import { CalendarDays, Check, ExternalLink, Info, LocateFixed, MapPin, Minus, Palette, Plus, Sparkles, Tag } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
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
  composeBookingNotes,
  formatBookingNotesOverflowError,
  MAX_BOOKING_NOTES_CODEPOINTS,
  PHOTO_TONE_PRESETS,
  PhotoToneId,
} from '../utils/bookingNotes';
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
  getCurrentWeekendEndIso,
  getTodayVnIso,
  getUpcomingDates,
  isValidVietnamesePhone,
  resolveDaySlots,
} from '../utils/studioLogic';
import { ShootPlanCard } from './ShootPlanCard';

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
  onConsumeAiPrefill?: () => void;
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
  onConsumeAiPrefill,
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
  const mapRequestSeqRef = useRef(0);
  const mapAbortRef = useRef<AbortController | null>(null);

  const cancelPendingMapResolve = (): number => {
    mapAbortRef.current?.abort();
    mapAbortRef.current = null;
    mapRequestSeqRef.current += 1;
    setResolvingMap(false);
    return mapRequestSeqRef.current;
  };

  useEffect(() => {
    return () => {
      mapAbortRef.current?.abort();
    };
  }, []);
  const [spotTip, setSpotTip] = useState<{
    area?: string;
    bestTime: string;
    outfitTip: string;
  } | null>(null);
  const [selectedToneId, setSelectedToneId] = useState<PhotoToneId | null>(null);
  const [notes, setNotes] = useState('');
  const [referralCode, setReferralCode] = useState(() =>
    typeof window !== 'undefined' ? extractReferralCodeFromSearch(window.location.search) : '',
  );
  const [allowPortfolio, setAllowPortfolio] = useState(true);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const paymentMethod = 'vietqr' as const;
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const lastAppliedPrefillIdRef = useRef<string | null>(null);
  const [aiPrefillNotice, setAiPrefillNotice] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const planAnchorRef = useRef<HTMLDivElement | null>(null);
  const [sectionInView, setSectionInView] = useState(false);
  const [planInView, setPlanInView] = useState(false);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const sectionEl = sectionRef.current;
    const planEl = planAnchorRef.current;

    const sectionObserver = sectionEl
      ? new IntersectionObserver(
          (entries) => {
            setSectionInView(Boolean(entries[0]?.isIntersecting));
          },
          { threshold: 0.02 },
        )
      : null;

    const planObserver = planEl
      ? new IntersectionObserver(
          (entries) => {
            setPlanInView(Boolean(entries[0]?.isIntersecting));
          },
          { threshold: 0.15 },
        )
      : null;

    if (sectionEl && sectionObserver) sectionObserver.observe(sectionEl);
    if (planEl && planObserver) planObserver.observe(planEl);

    return () => {
      sectionObserver?.disconnect();
      planObserver?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!aiPrefill) return;
    const prefillId = aiPrefill.requestId || JSON.stringify(aiPrefill);
    if (lastAppliedPrefillIdRef.current === prefillId) return;
    lastAppliedPrefillIdRef.current = prefillId;

    const targetPkg =
      (aiPrefill.packageId && visiblePackages.find((p) => p.id === aiPrefill.packageId)) ||
      visiblePackages.find((p) => p.id === selectedPkgId) ||
      visiblePackages[0] ||
      packages[0];

    if (aiPrefill.packageId && visiblePackages.some((p) => p.id === aiPrefill.packageId)) {
      setSelectedPkgId(aiPrefill.packageId);
    }
    if (typeof aiPrefill.studentCount === 'number' && aiPrefill.studentCount > 0) {
      const minS = targetPkg?.minStudents ?? 20;
      const maxS = targetPkg?.maxStudents ?? 45;
      setStudentCount(Math.min(maxS, Math.max(minS, Math.round(aiPrefill.studentCount))));
    }

    const targetDate =
      aiPrefill.date && upcomingDates.includes(aiPrefill.date)
        ? aiPrefill.date
        : selectedDate;
    if (aiPrefill.date && upcomingDates.includes(aiPrefill.date)) {
      setSelectedDate(aiPrefill.date);
    }

    if (aiPrefill.slotId) {
      const resolvedSlots = resolveDaySlots(targetDate, activeProfile, dateOverrides, bookedSlots);
      const isAvailable = resolvedSlots.some(
        (s) => s.slotId === aiPrefill.slotId && s.state === 'available',
      );
      setSelectedSlotId(isAvailable ? aiPrefill.slotId : '');
    }

    if (aiPrefill.location && aiPrefill.location.trim()) {
      cancelPendingMapResolve();
      setLocation(aiPrefill.location.trim());
      setSpotTip(null);
      setPinnedCoords(null);
      setDetectedDistanceKm(null);
      setMapInput('');
      setMapNotice(null);
    }
    if (aiPrefill.customerName) setCustomerName(aiPrefill.customerName);
    if (aiPrefill.customerPhone) setCustomerPhone(aiPrefill.customerPhone);
    if (aiPrefill.promoCode) setPromoCodeInput(aiPrefill.promoCode);
    if (aiPrefill.notes) setNotes(aiPrefill.notes);
    setAiPrefillNotice(
      'Trợ lý AI đã điền sẵn thông tin đặt lịch giúp bạn — kiểm tra lại và bấm xác nhận bên dưới.',
    );
    onConsumeAiPrefill?.();
  }, [
    aiPrefill,
    upcomingDates,
    visiblePackages,
    packages,
    selectedPkgId,
    selectedDate,
    activeProfile,
    dateOverrides,
    bookedSlots,
    onConsumeAiPrefill,
  ]);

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

  const selectedMinStudents = selectedPkg.minStudents ?? 20;
  const selectedMaxStudents = selectedPkg.maxStudents ?? 45;
  const selectedMinTotal = selectedPkg.minTotal ?? 250000;

  useEffect(() => {
    if (!selectedPkg.isPerStudent) return;
    setStudentCount((c) => Math.min(selectedMaxStudents, Math.max(selectedMinStudents, c)));
  }, [selectedPkg.id, selectedPkg.isPerStudent, selectedMinStudents, selectedMaxStudents]);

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

  // Automatically clear selectedSlotId if the chosen slot is no longer available
  useEffect(() => {
    if (!selectedSlotId) return;
    const match = daySlots.find((s) => s.slotId === selectedSlotId);
    if (!match || match.state !== 'available') {
      setSelectedSlotId('');
    }
  }, [daySlots, selectedSlotId]);

  const selectedTone = useMemo(
    () => PHOTO_TONE_PRESETS.find((t) => t.id === selectedToneId) ?? null,
    [selectedToneId],
  );

  const composedNotes = useMemo(
    () =>
      composeBookingNotes({
        userNotes: notes,
        toneLabel: selectedTone?.label,
        referralCode,
      }),
    [notes, selectedTone, referralCode],
  );

  const defaultPeopleCount = useMemo(() => {
    if (selectedPkg.isPerStudent) return studentCount;
    const extraPeople = addonQuantities['extra-person'] ?? 0;
    let basePeople = 1;
    if (selectedPkg.id === 'duo-pack') basePeople = 2;
    else if (selectedPkg.id === 'squad-trio') basePeople = 3;
    else if (selectedPkg.id === 'squad-max') basePeople = 4;
    else if (selectedPkg.id === 'group-mini') basePeople = 6;
    return basePeople + extraPeople;
  }, [selectedPkg, studentCount, addonQuantities]);

  const selectedSlotDef = selectedSlotId
    ? TIME_SLOTS.find((s) => s.id === selectedSlotId) ?? null
    : null;
  const selectedSlotDisplayLabel = selectedSlotDef
    ? `${selectedSlotDef.label} (${selectedSlotDef.timeRange})`
    : 'Chưa chọn ca';

  const hasMobileQuickBar = siteContent.uiUx?.showMobileQuickBar !== false;
  const hasAiWidget = siteContent.uiUx?.showAiWidget !== false;
  const mobileQuoteBarBottomClass = hasMobileQuickBar
    ? 'bottom-[2.7rem]'
    : hasAiWidget
      ? 'bottom-[4.5rem]'
      : 'bottom-3';
  const showMobileLiveQuoteBar = sectionInView && !planInView;

  const handleMobileQuoteCta = () => {
    const targetId = !selectedSlotId
      ? 'booking'
      : customerName.trim().length >= 2 && customerPhone.trim().length >= 9
        ? 'shoot-plan-card'
        : 'booking-customer-info';
    document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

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

    setSpotTip(null);
    const coords = parseCoordsFromInput(mapRaw) || parseCoordsFromInput(loc);
    if (loc) {
      setLocation(loc);
    } else if (coords) {
      setLocation(`Điểm hẹn Google Maps (${formatCoordsLabel(coords)})`);
    }

    if (coords) {
      cancelPendingMapResolve();
      setMapInput(formatCoordsLabel(coords));
      applyResolvedCoordinates(coords, `Địa điểm của gói ${pkg.name}`);
    } else if (mapRaw) {
      cancelPendingMapResolve();
      setMapInput(mapRaw);
    }
  };

  const handleMapInputChange = async (rawValue: string) => {
    const requestId = cancelPendingMapResolve();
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
      const controller = new AbortController();
      mapAbortRef.current = controller;
      setResolvingMap(true);
      try {
        const res = await fetch('/api/maps/resolve-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: trimmed }),
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          lat?: number;
          lng?: number;
          error?: string;
        };
        if (requestId !== mapRequestSeqRef.current) return;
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
      } catch (err) {
        if (requestId !== mapRequestSeqRef.current) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setMapNotice('Không kết nối được máy chủ để giải mã link rút gọn. Bạn có thể dán thẳng dãy số tọa độ.');
      } finally {
        if (requestId === mapRequestSeqRef.current) {
          mapAbortRef.current = null;
          setResolvingMap(false);
        }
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
    const requestId = cancelPendingMapResolve();
    setResolvingMap(true);
    setMapNotice(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (requestId !== mapRequestSeqRef.current) return;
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
        if (requestId !== mapRequestSeqRef.current) return;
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
    if (submitLockRef.current) return;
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

    if (!composedNotes.isValid) {
      setFormError(formatBookingNotesOverflowError(composedNotes.overflow));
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

    if (quote.freeAddonName && quote.discountAmount === 0) {
      const promoTag = quote.appliedPromoCode ? ` (${quote.appliedPromoCode})` : '';
      addonSummary.push(`Quà tặng${promoTag}: ${quote.freeAddonName} (0đ)`);
    }

    const slotDef = TIME_SLOTS.find((s) => s.id === selectedSlotId);
    const peopleCount = defaultPeopleCount;

    const cleanedLocation = location.trim();
    const locationHasCoords = Boolean(parseCoordsFromInput(cleanedLocation));
    const finalLocation =
      pinnedCoords && !locationHasCoords
        ? `${cleanedLocation} (GPS: ${formatCoordsLabel(pinnedCoords)})`
        : cleanedLocation;

    const newBooking: BookingRecord = {
      bookingCode: generateBookingCode(),
      ownerUid: 'guest-web',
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
      notes: composedNotes.text,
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

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const result = await onCreateBooking(newBooking);
      if (result && !result.ok) {
        setFormError(result.error || 'Không thể tạo đơn đặt lịch. Vui lòng thử lại.');
      }
    } catch {
      setFormError('Không thể kết nối máy chủ đặt lịch. Vui lòng kiểm tra mạng và thử lại.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <section ref={sectionRef} id="pricing" className="border-t border-hairline py-16 sm:py-20">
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
                    } else {
                      setQuizResultNote(
                        'Gói phù hợp hiện đang tạm ẩn. Vui lòng chọn trực tiếp một gói đang mở ở danh sách bên dưới hoặc nhắn Zalo để được tư vấn.',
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
                            ? 'border-season bg-surface ring-1 ring-inset ring-[var(--accent-season)]'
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
                            {pkg.isPerStudent
                              ? `Tối thiểu ${formatVnd(pkg.minTotal ?? 250000)}`
                              : 'Full ảnh gốc lọc lỗi'}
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
                      Từ {selectedMinStudents} đến {selectedMaxStudents} bạn ·{' '}
                      {formatVnd(selectedPkg.price)}/bạn (tối thiểu {formatVnd(selectedMinTotal)})
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setStudentCount((c) => Math.max(selectedMinStudents, c - 1))
                      }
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
                      onClick={() =>
                        setStudentCount((c) => Math.min(selectedMaxStudents, c + 1))
                      }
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

              {/* Quick Jump Chips */}
              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const today = upcomingDates[0];
                    if (today) {
                      setSelectedDate(today);
                      setSelectedSlotId('');
                    }
                  }}
                  className="rounded-full border border-hairline bg-canvas px-3 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-season hover:text-ink"
                >
                  Hôm nay
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const weekendEndIso = getCurrentWeekendEndIso(upcomingDates[0]);
                    const nextWeekend = upcomingDates.find((dtStr) => {
                      if (dtStr > weekendEndIso) return false;
                      const [yy, mm, dd] = dtStr.split('-').map(Number);
                      const dow = new Date(yy, mm - 1, dd).getDay();
                      if (dow !== 0 && dow !== 6) return false;
                      return resolveDaySlots(dtStr, activeProfile, dateOverrides, bookedSlots).some(
                        (s) => s.state === 'available',
                      );
                    });
                    if (nextWeekend) {
                      setSelectedDate(nextWeekend);
                      setSelectedSlotId('');
                    }
                  }}
                  className="rounded-full border border-hairline bg-canvas px-3 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-season hover:text-ink"
                >
                  Cuối tuần này
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextAfternoon = upcomingDates.find((dtStr) =>
                      resolveDaySlots(dtStr, activeProfile, dateOverrides, bookedSlots).some(
                        (s) => s.slotId === 'afternoon' && s.state === 'available',
                      ),
                    );
                    if (nextAfternoon) {
                      setSelectedDate(nextAfternoon);
                      setSelectedSlotId('afternoon');
                    }
                  }}
                  className="rounded-full border border-hairline bg-canvas px-3 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-season hover:text-ink"
                >
                  Ca chiều sớm nhất
                </button>
              </div>

              {/* 21-Day Compact Date Selector (1-row horizontal strip on mobile, 7-col grid on desktop) */}
              <div className="mt-3 flex snap-x gap-2 overflow-x-auto pb-1.5 sm:grid sm:grid-cols-7 sm:overflow-visible sm:pb-0">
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
                      className={`flex min-w-[68px] shrink-0 snap-start flex-col items-center rounded-xl border px-2 py-2.5 text-center transition-colors sm:min-w-0 sm:shrink ${
                        isSelected
                          ? 'border-season bg-season text-[var(--accent-on)]'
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
            <div
              id="booking-customer-info"
              className="scroll-mt-24 rounded-2xl border border-hairline bg-surface p-6"
            >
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
                    setSpotTip(null);
                    const inlineCoords = parseCoordsFromInput(val);
                    if (inlineCoords) {
                      cancelPendingMapResolve();
                      setMapInput(formatCoordsLabel(inlineCoords));
                      applyResolvedCoordinates(inlineCoords, 'Đã nhận tọa độ trong địa điểm');
                    } else if (pinnedCoords) {
                      cancelPendingMapResolve();
                      setPinnedCoords(null);
                      setDetectedDistanceKm(null);
                      setMapInput('');
                      setMapNotice(
                        'Bạn vừa đổi địa điểm — đã xóa tọa độ cũ. Hãy chọn lại điểm gợi ý hoặc dán tọa độ mới nếu muốn tự đo khoảng cách.',
                      );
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
                        cancelPendingMapResolve();
                        setLocation(spot.name);
                        setMapInput(formatCoordsLabel(spot.coords));
                        applyResolvedCoordinates(spot.coords, `Đã chọn ${spot.area}`);
                        setSpotTip({
                          area: spot.area,
                          bestTime: spot.bestTime,
                          outfitTip: spot.outfitTip,
                        });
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
                          ? 'text-emerald-800 dark:text-emerald-300'
                          : 'text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {mapNotice}
                    </p>
                  )}
                </div>
              </div>

              {/* Visual Color Tone & Mood Picker */}
              <div className="mt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
                    <Palette className="h-3.5 w-3.5 text-season" />
                    Tone màu &amp; Mood ảnh mong muốn (tùy chọn)
                  </span>
                  {selectedTone && (
                    <button
                      type="button"
                      onClick={() => setSelectedToneId(null)}
                      className="text-[11px] font-semibold text-season hover:underline"
                    >
                      Bỏ chọn tone
                    </button>
                  )}
                </div>

                <div
                  role="group"
                  aria-label="Chọn tone màu và mood ảnh"
                  className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  {PHOTO_TONE_PRESETS.map((tone) => {
                    const active = selectedToneId === tone.id;
                    return (
                      <button
                        key={tone.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setSelectedToneId((prev) => (prev === tone.id ? null : tone.id))
                        }
                        className={`flex flex-col justify-between rounded-xl border p-3 text-left transition-all ${
                          active
                            ? 'border-season bg-season-soft ring-1 ring-inset ring-[var(--accent-season)]'
                            : 'border-hairline bg-canvas hover:border-strong/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-ink">{tone.label}</span>
                          <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                            {tone.swatches.map((hex, i) => (
                              <span
                                key={`${tone.id}_swatch_${i}`}
                                className="h-3 w-3 rounded-full border border-black/15 dark:border-white/20"
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-snug text-ink-secondary">
                          {tone.shortDesc}
                        </p>
                        <p className="mt-1 text-[10px] text-ink-muted">Hợp: {tone.bestFor}</p>
                      </button>
                    );
                  })}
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
                  aria-invalid={!composedNotes.isValid}
                  aria-describedby="booking-notes-counter"
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="VD: Chụp áo dài đỏ, thích tone film ấm nhẹ..."
                  className={`mt-1.5 w-full rounded-xl border bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:outline-none ${
                    composedNotes.isValid
                      ? 'border-hairline focus:border-season'
                      : 'border-red-500 focus:border-red-500 dark:border-red-400'
                  }`}
                />
                <div
                  id="booking-notes-counter"
                  className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <span className="text-ink-muted">
                    {selectedTone || sanitizeReferralCode(referralCode)
                      ? 'Bộ đếm đã bao gồm tag Tone màu / Mã giới thiệu.'
                      : 'Giới hạn tối đa 500 ký tự Unicode.'}
                  </span>
                  {composedNotes.isValid ? (
                    <span
                      className={`font-mono-num ${
                        composedNotes.remainingCodePoints <= 40
                          ? 'font-semibold text-amber-700 dark:text-amber-300'
                          : 'text-ink-muted'
                      }`}
                    >
                      Còn {composedNotes.remainingCodePoints}/{MAX_BOOKING_NOTES_CODEPOINTS} ký tự
                    </span>
                  ) : (
                    <span
                      role="alert"
                      className="font-mono-num font-semibold text-red-700 dark:text-red-300"
                    >
                      Vượt quá {MAX_BOOKING_NOTES_CODEPOINTS} ký tự (dư {composedNotes.overflow} ký
                      tự)
                    </span>
                  )}
                </div>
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
                {sanitizeReferralCode(referralCode).length > 0 && (
                  <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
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
                  className="mt-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 dark:border-red-500/40 dark:bg-red-950/50 dark:text-red-200"
                >
                  {formError}
                </div>
              )}

              {siteContent.bookingPaused ? (
                <div
                  role="status"
                  className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200"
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
                  disabled={submitting}
                  className="mt-6 w-full rounded-xl bg-season px-6 py-3.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting
                    ? 'Đang tạo đơn & giữ ca chụp...'
                    : `Tạo đơn đặt lịch & Mở mã VietQR (${formatVnd(quote.depositAmount)})`}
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

              {/* Unified Presentational Shoot Plan Card (Split-Bill + Light/Outfit + Tone + Zalo Copy + Canvas 2D PNG) */}
              <div ref={planAnchorRef}>
                <ShootPlanCard
                  brandName={siteContent.brandName}
                  seasonName={activeCampaign.shortName}
                  packageName={
                    selectedPkg.isPerStudent
                      ? `${selectedPkg.name} (${studentCount} bạn)`
                      : selectedPkg.name
                  }
                  retouchQuota={quote.totalRetouchQuota}
                  dateLabel={formatDateVi(selectedDate)}
                  slotId={selectedSlotId}
                  slotLabel={selectedSlotDisplayLabel}
                  location={location}
                  presetSpotTip={spotTip}
                  selectedTone={selectedTone}
                  totalAmount={quote.totalAmount}
                  depositAmount={quote.depositAmount}
                  remainingAmount={quote.remainingAmount}
                  defaultPeopleCount={defaultPeopleCount}
                  appliedPromoCode={quote.appliedPromoCode}
                  discountAmount={quote.discountAmount}
                  zaloPhone={siteContent.zaloPhone}
                  tiktokHandle={siteContent.tiktokHandle}
                  region={siteContent.region}
                  seasonTheme={activeCampaign.theme}
                />
              </div>
            </div>
          </aside>
        </div>
      </div>

      {/* Mobile Live Quote Bar (only visible while scrolling pricing/booking before reaching ShootPlanCard) */}
      {showMobileLiveQuoteBar && (
        <div
          role="region"
          aria-label="Báo giá nhanh trên điện thoại"
          className={`fixed inset-x-3 z-[45] md:hidden ${mobileQuoteBarBottomClass}`}
        >
          <div className="flex h-9 items-center justify-between gap-2 rounded-full border border-strong/25 bg-surface/95 pr-1 pl-3.5 shadow-lg backdrop-blur-sm">
            <p className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink">
              <span className="font-semibold">{selectedPkg.name}</span>
              <span className="mx-1 text-ink-muted">·</span>
              <span className="font-mono-num font-bold text-season">
                {formatVnd(quote.totalAmount)}
              </span>
              <span className="font-mono-num ml-1 text-[10px] text-ink-muted">
                (cọc {formatVnd(quote.depositAmount)})
              </span>
            </p>
            <button
              type="button"
              onClick={handleMobileQuoteCta}
              className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full bg-season px-3 text-[11px] font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90"
            >
              Xem &amp; Đặt
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
