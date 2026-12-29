import {
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  FolderCheck,
  FolderPlus,
  Heart,
  ImagePlus,
  KeyRound,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  canAuthenticateAdminWorker,
  clearSavedAdminBridgeConfig,
  deletePhotoFromDriveViaWorker,
  fetchAdminGalleriesViaWorker,
  formatFileSize,
  getBridgeConfig,
  hasReadyDriveFolders,
  hydrateAdminBridgeConfig,
  initDriveFolderViaWorker,
  loadSavedAdminBridgeConfig,
  normalizeWorkerBaseUrl,
  resolvePhotoDownloadUrl,
  resolvePhotoPreviewUrl,
  saveAdminBridgeConfig,
  uploadPhotoToDriveViaWorker,
} from '../../services/bridgeApi';
import {
  BookingRecord,
  DrivePhotoKind,
  GalleryPhoto,
  GalleryRecord,
  PackageCategory,
  PortfolioItem,
  SiteContent,
} from '../../types/studio';
import {
  compressImageFile,
  normalizeImageUrl,
  sanitizeExternalHref,
  sanitizeImageSrc,
} from '../../utils/mediaHelper';
import { formatDateVi } from '../../utils/studioLogic';

interface AdminPhotosPanelProps {
  siteContent: SiteContent;
  portfolio: PortfolioItem[];
  bookings: BookingRecord[];
  galleries: GalleryRecord[];
  onUpdateSiteContent: (next: SiteContent) => void;
  onAddPortfolioItem: (item: PortfolioItem) => void;
  onUpdatePortfolioItem: (item: PortfolioItem) => void;
  onDeletePortfolioItem: (id: string) => void;
  onReorderPortfolio: (nextList: PortfolioItem[]) => void;
  onUpdateBooking: (updated: BookingRecord, options?: { skipCloudSync?: boolean }) => void;
  onDeleteBooking: (bookingCode: string) => void;
  onUpdateGallery: (
    updated: GalleryRecord,
    options?: { skipCloudSync?: boolean; mergePhoto?: GalleryPhoto },
  ) => void;
  onMergeCloudGalleries?: (incoming: GalleryRecord[]) => void;
  onOpenDppForCode?: (bookingCode: string) => void;
}

interface UploadQueueItem {
  id: string;
  bookingCode: string;
  filename: string;
  folderType: DrivePhotoKind;
  status: 'uploading' | 'done' | 'skipped' | 'error';
  error?: string;
  file?: File;
}

const CATEGORY_OPTIONS: { id: PackageCategory; label: string }[] = [
  { id: 'solo', label: 'Solo & Portrait' },
  { id: 'duo_squad', label: 'Duo & Squad' },
  { id: 'school_yearbook', label: 'Trường lớp & Kỷ yếu' },
  { id: 'sport_action', label: 'Thể thao & Action' },
  { id: 'photo_reels', label: 'Chụp đêm & Reels' },
];

export function AdminPhotosPanel({
  siteContent,
  portfolio,
  bookings,
  galleries,
  onUpdateSiteContent,
  onAddPortfolioItem,
  onUpdatePortfolioItem,
  onDeletePortfolioItem,
  onReorderPortfolio,
  onUpdateBooking,
  onDeleteBooking,
  onUpdateGallery,
  onMergeCloudGalleries,
  onOpenDppForCode,
}: AdminPhotosPanelProps) {
  const [subTab, setSubTab] = useState<'drive_clients' | 'portfolio'>('drive_clients');

  // Bridge Worker config persisted locally on Admin PC (with explicit clear option)
  const initialBridge = useMemo(() => hydrateAdminBridgeConfig(), []);
  const [workerUrlInput, setWorkerUrlInput] = useState(initialBridge.workerUrl);
  const [adminKeyInput, setAdminKeyInput] = useState(initialBridge.adminKey);
  const [hasSavedCredentials, setHasSavedCredentials] = useState(() =>
    Boolean(loadSavedAdminBridgeConfig()),
  );
  const [showBridgeConfig, setShowBridgeConfig] = useState(!initialBridge.workerUrl);
  const [bridgeFeedback, setBridgeFeedback] = useState<string | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [syncingCloud, setSyncingCloud] = useState(false);

  // Customer Drive list & selection
  const [customerSearch, setCustomerSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState<'all' | 'ready' | 'missing'>('all');
  const [selectedCode, setSelectedCode] = useState<string>(
    bookings[0]?.bookingCode || galleries[0]?.bookingCode || '',
  );
  const [initializingCode, setInitializingCode] = useState<string | null>(null);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);

  // Drag & Drop state for the two Drive zones
  const [dragOverZone, setDragOverZone] = useState<DrivePhotoKind | null>(null);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'raw' | 'retouch' | 'selected'>('all');
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});

  // Hero Cover & Portfolio state (Tab 2)
  const [heroUrlInput, setHeroUrlInput] = useState(
    siteContent.heroCoverUrl && !siteContent.heroCoverUrl.startsWith('data:')
      ? siteContent.heroCoverUrl
      : '',
  );
  const galleriesRef = useRef<GalleryRecord[]>(galleries);
  galleriesRef.current = galleries;

  useEffect(() => {
    setHeroUrlInput(
      siteContent.heroCoverUrl && !siteContent.heroCoverUrl.startsWith('data:')
        ? siteContent.heroCoverUrl
        : '',
    );
  }, [siteContent.heroCoverUrl]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<PackageCategory>('solo');
  const [location, setLocation] = useState('Châu Thành, An Giang');
  const [exif, setExif] = useState('50mm · f/1.8 · Natural Light');
  const [aspect, setAspect] = useState<'landscape' | 'portrait'>('landscape');
  const [imageUrl, setImageUrl] = useState('');
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const activeBridge = useMemo(
    () => ({
      workerUrl: normalizeWorkerBaseUrl(workerUrlInput) || getBridgeConfig().workerUrl,
      adminKey: adminKeyInput.trim(),
    }),
    [workerUrlInput, adminKeyInput],
  );

  // Persist bridge config in an effect (never as a side effect inside useMemo)
  useEffect(() => {
    saveAdminBridgeConfig(workerUrlInput, adminKeyInput);
  }, [workerUrlInput, adminKeyInput]);

  const bridgeAuthReady = canAuthenticateAdminWorker(activeBridge);

  const handleWorkerUrlChange = (val: string) => {
    setWorkerUrlInput(val);
    setHasSavedCredentials(Boolean(val.trim() || adminKeyInput.trim()));
  };

  const handleAdminKeyChange = (val: string) => {
    setAdminKeyInput(val);
    setHasSavedCredentials(Boolean(workerUrlInput.trim() || val.trim()));
  };

  const handleClearSavedBridge = () => {
    const cleared = clearSavedAdminBridgeConfig();
    setWorkerUrlInput(cleared.workerUrl);
    setAdminKeyInput(cleared.adminKey);
    setHasSavedCredentials(false);
    setBridgeFeedback('Đã xóa URL Worker & X-Admin-Key lưu trên trình duyệt này.');
  };

  const handleConfirmDeleteOrder = (bookingCode: string) => {
    onDeleteBooking(bookingCode);
    setConfirmDeleteCode(null);
    if (selectedCode.toUpperCase() === bookingCode.toUpperCase()) {
      const nextRemaining = bookings.find(
        (b) => b.bookingCode.toUpperCase() !== bookingCode.toUpperCase(),
      );
      setSelectedCode(nextRemaining?.bookingCode || '');
    }
    setBridgeFeedback(`Đã xóa đơn ${bookingCode} khỏi danh sách và đồng bộ xóa trên Firestore.`);
  };

  // Build unified customer list merging bookings + any gallery-only entries
  const customerRows = useMemo(() => {
    const galleryByCode = new Map<string, GalleryRecord>();
    for (const g of galleries) {
      galleryByCode.set(g.bookingCode.toUpperCase(), g);
    }

    const seen = new Set<string>();
    const rows: {
      bookingCode: string;
      customerName: string;
      packageName: string;
      date: string;
      pin: string;
      retouchQuota: number;
      balanceAmount: number;
      booking?: BookingRecord;
      gallery?: GalleryRecord;
      driveReady: boolean;
      rootFolderId?: string;
      rawFolderId?: string;
      retouchFolderId?: string;
      driveFolderUrl: string;
      rawCount: number;
      retouchCount: number;
      totalPhotos: number;
    }[] = [];

    for (const b of bookings) {
      const code = b.bookingCode.toUpperCase();
      seen.add(code);
      const g = galleryByCode.get(code);
      const rootFolderId = g?.rootFolderId || b.rootFolderId;
      const rawFolderId = g?.rawFolderId || b.rawFolderId;
      const retouchFolderId = g?.retouchFolderId || b.retouchFolderId;
      const photos = g?.photos ?? [];
      const rawCount = photos.filter((p) => (p.folderType ?? 'raw') === 'raw').length;
      const retouchCount = photos.filter((p) => p.folderType === 'retouch').length;

      rows.push({
        bookingCode: b.bookingCode,
        customerName: b.customerName,
        packageName: b.packageName,
        date: b.date,
        pin: g?.pin || b.galleryPin,
        retouchQuota: g?.retouchQuota ?? b.retouchQuota,
        balanceAmount: g?.balanceAmount ?? Math.max(0, b.totalAmount - b.depositAmount),
        booking: b,
        gallery: g,
        driveReady: hasReadyDriveFolders({ rootFolderId, rawFolderId, retouchFolderId }),
        rootFolderId,
        rawFolderId,
        retouchFolderId,
        driveFolderUrl: g?.driveFolderUrl || b.driveFolderUrl || '',
        rawCount,
        retouchCount,
        totalPhotos: photos.length,
      });
    }

    for (const g of galleries) {
      const code = g.bookingCode.toUpperCase();
      if (seen.has(code)) continue;
      const photos = g.photos ?? [];
      const rawCount = photos.filter((p) => (p.folderType ?? 'raw') === 'raw').length;
      const retouchCount = photos.filter((p) => p.folderType === 'retouch').length;

      rows.push({
        bookingCode: g.bookingCode,
        customerName: g.customerName,
        packageName: g.packageName,
        date: g.updatedAtIso.slice(0, 10),
        pin: g.pin,
        retouchQuota: g.retouchQuota,
        balanceAmount: g.balanceAmount,
        gallery: g,
        driveReady: hasReadyDriveFolders(g),
        rootFolderId: g.rootFolderId,
        rawFolderId: g.rawFolderId,
        retouchFolderId: g.retouchFolderId,
        driveFolderUrl: g.driveFolderUrl,
        rawCount,
        retouchCount,
        totalPhotos: photos.length,
      });
    }

    return rows;
  }, [bookings, galleries]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return customerRows.filter((row) => {
      if (folderFilter === 'ready' && !row.driveReady) return false;
      if (folderFilter === 'missing' && row.driveReady) return false;
      if (!q) return true;
      return (
        row.bookingCode.toLowerCase().includes(q) ||
        row.customerName.toLowerCase().includes(q) ||
        row.packageName.toLowerCase().includes(q)
      );
    });
  }, [customerRows, customerSearch, folderFilter]);

  const selectedCustomer =
    customerRows.find((r) => r.bookingCode.toUpperCase() === selectedCode.toUpperCase()) ??
    customerRows[0] ??
    null;

  const selectedPhotos = useMemo(
    () => selectedCustomer?.gallery?.photos ?? [],
    [selectedCustomer],
  );

  const visibleThumbnails = useMemo(() => {
    return selectedPhotos.filter((p) => {
      const kind: DrivePhotoKind = p.folderType ?? 'raw';
      if (previewFilter === 'raw') return kind === 'raw';
      if (previewFilter === 'retouch') return kind === 'retouch';
      if (previewFilter === 'selected') return p.selected;
      return true;
    });
  }, [selectedPhotos, previewFilter]);

  const readyCount = customerRows.filter((r) => r.driveReady).length;
  const missingCount = customerRows.length - readyCount;

  const ensureLocalGalleryForRow = (row: (typeof customerRows)[number]): GalleryRecord => {
    if (row.gallery) return row.gallery;
    return {
      bookingCode: row.bookingCode,
      ownerUid: row.booking?.ownerUid || 'admin-manual',
      customerName: row.customerName,
      packageName: row.packageName,
      pin: row.pin,
      driveFolderUrl: row.driveFolderUrl,
      rootFolderId: row.rootFolderId,
      rawFolderId: row.rawFolderId,
      retouchFolderId: row.retouchFolderId,
      retouchQuota: row.retouchQuota,
      selectionLocked: false,
      balancePaid: false,
      balanceAmount: row.balanceAmount,
      photos: [],
      updatedAtIso: new Date().toISOString(),
    };
  };

  const handleInitDriveFolder = async (row: (typeof customerRows)[number]) => {
    setBridgeError(null);
    setBridgeFeedback(null);
    if (!activeBridge.workerUrl || !bridgeAuthReady) {
      setShowBridgeConfig(true);
      setBridgeError(
        'Vui lòng nhập URL Cloudflare Worker và đăng nhập tài khoản Google Admin (hoặc nhập X-Admin-Key) để khởi tạo thư mục Google Drive 5 TB.',
      );
      return;
    }

    setInitializingCode(row.bookingCode);
    try {
      const result = await initDriveFolderViaWorker({
        bookingCode: row.bookingCode,
        customerName: row.customerName,
        customerPhone: row.booking?.customerPhone,
        location: row.booking?.location,
        date: row.booking?.date,
        slotId: row.booking?.slotId,
        packageId: row.booking?.packageId,
        packageName: row.packageName,
        totalAmount: row.booking?.totalAmount,
        depositAmount: row.booking?.depositAmount,
        balanceAmount: row.balanceAmount,
        retouchQuota: row.retouchQuota,
        galleryPin: row.pin,
        allowPortfolio: row.booking?.allowPortfolio ?? true,
        ownerUid: row.booking?.ownerUid,
      });

      if (row.booking) {
        onUpdateBooking(
          {
            ...row.booking,
            rootFolderId: result.rootFolderId,
            rawFolderId: result.rawFolderId,
            retouchFolderId: result.retouchFolderId,
            driveFolderUrl: result.driveFolderUrl,
          },
          { skipCloudSync: true },
        );
      }

      const baseGallery = ensureLocalGalleryForRow(row);
      onUpdateGallery(
        {
          ...baseGallery,
          rootFolderId: result.rootFolderId,
          rawFolderId: result.rawFolderId,
          retouchFolderId: result.retouchFolderId,
          driveFolderUrl: result.driveFolderUrl,
          updatedAtIso: new Date().toISOString(),
        },
        { skipCloudSync: true },
      );

      setSelectedCode(row.bookingCode);
      setBridgeFeedback(
        `Đã khởi tạo cây thư mục Studio_Bookings/${row.bookingCode} - ${row.customerName} (01_Anh_Goc & 02_Retouch) trên Google Drive 5 TB.`,
      );
    } catch (err) {
      setBridgeError(
        err instanceof Error ? err.message : 'Không thể tạo thư mục trên Google Drive.',
      );
    } finally {
      setInitializingCode(null);
    }
  };

  const handleSyncCloudGalleries = async () => {
    setBridgeError(null);
    setBridgeFeedback(null);
    setSyncingCloud(true);
    try {
      const list = await fetchAdminGalleriesViaWorker();
      if (onMergeCloudGalleries) {
        onMergeCloudGalleries(list);
      } else {
        list.forEach((g) => onUpdateGallery(g, { skipCloudSync: true }));
      }
      setBridgeFeedback(`Đã đồng bộ ${list.length} thư viện ảnh từ Firestore (nostaldern-drive).`);
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Không thể đồng bộ từ Cloudflare Worker.');
    } finally {
      setSyncingCloud(false);
    }
  };

  const handleUploadFilesToDrive = async (
    filesInput: FileList | File[] | null,
    folderType: DrivePhotoKind,
    overrideBookingCode?: string,
  ) => {
    const targetRow = overrideBookingCode
      ? customerRows.find(
          (r) => r.bookingCode.toUpperCase() === overrideBookingCode.toUpperCase(),
        ) ?? null
      : selectedCustomer;
    if (!targetRow || !filesInput || filesInput.length === 0) return;
    setBridgeError(null);
    setBridgeFeedback(null);

    if (!activeBridge.workerUrl || !bridgeAuthReady) {
      setShowBridgeConfig(true);
      setBridgeError(
        'Vui lòng nhập URL Cloudflare Worker và đăng nhập Google Admin (hoặc nhập X-Admin-Key tại máy này) để đẩy ảnh thẳng lên Google Drive 5 TB.',
      );
      return;
    }

    const files = Array.from(filesInput);
    const latestFromRef = galleriesRef.current.find(
      (g) => g.bookingCode.toUpperCase() === targetRow.bookingCode.toUpperCase(),
    );
    let workingGallery = latestFromRef ?? ensureLocalGalleryForRow(targetRow);
    const existingNamesInFolder = new Set(
      workingGallery.photos
        .filter((p) => (p.folderType ?? 'raw') === folderType)
        .map((p) => p.filename.trim().toLowerCase()),
    );

    const queueBatch: UploadQueueItem[] = files.map((f, idx) => {
      const isDuplicate = existingNamesInFolder.has(f.name.trim().toLowerCase());
      return {
        id: `${Date.now()}-${idx}-${f.name}`,
        bookingCode: targetRow.bookingCode,
        filename: f.name,
        folderType,
        status: isDuplicate ? 'skipped' : 'uploading',
        ...(isDuplicate ? { error: 'Trùng tên trong thư mục' } : { file: f }),
      };
    });
    setUploadQueue((prev) => [...queueBatch, ...prev].slice(0, 40));

    let workingBooking = targetRow.booking;
    let successCount = 0;
    let skippedCount = 0;

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const itemId = queueBatch[i].id;
      if (queueBatch[i].status === 'skipped') {
        skippedCount += 1;
        continue;
      }
      try {
        const uploaded = await uploadPhotoToDriveViaWorker({
          bookingCode: targetRow.bookingCode,
          customerName: targetRow.customerName,
          packageName: targetRow.packageName,
          galleryPin: targetRow.pin,
          retouchQuota: targetRow.retouchQuota,
          balanceAmount: targetRow.balanceAmount,
          folderType,
          file,
        });

        existingNamesInFolder.add(uploaded.photo.filename.trim().toLowerCase());
        const freshest = galleriesRef.current.find(
          (g) => g.bookingCode.toUpperCase() === targetRow.bookingCode.toUpperCase(),
        );
        const baseForMerge = freshest ?? workingGallery;
        const mergedPhotos = baseForMerge.photos.some((p) => p.id === uploaded.photo.id)
          ? baseForMerge.photos.map((p) => (p.id === uploaded.photo.id ? uploaded.photo : p))
          : [...baseForMerge.photos, uploaded.photo];

        workingGallery = {
          ...baseForMerge,
          rootFolderId: uploaded.folders.rootFolderId,
          rawFolderId: uploaded.folders.rawFolderId,
          retouchFolderId: uploaded.folders.retouchFolderId,
          driveFolderUrl: uploaded.folders.driveFolderUrl,
          photos: mergedPhotos,
          updatedAtIso: new Date().toISOString(),
        };
        onUpdateGallery(workingGallery, {
          skipCloudSync: true,
          mergePhoto: uploaded.photo,
        });

        if (workingBooking) {
          workingBooking = {
            ...workingBooking,
            rootFolderId: uploaded.folders.rootFolderId,
            rawFolderId: uploaded.folders.rawFolderId,
            retouchFolderId: uploaded.folders.retouchFolderId,
            driveFolderUrl: uploaded.folders.driveFolderUrl,
          };
          onUpdateBooking(workingBooking, { skipCloudSync: true });
        }

        successCount += 1;
        setUploadQueue((prev) =>
          prev.map((q) => (q.id === itemId ? { ...q, status: 'done', file: undefined } : q)),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi tải ảnh';
        setUploadQueue((prev) =>
          prev.map((q) => (q.id === itemId ? { ...q, status: 'error', error: msg } : q)),
        );
      }
    }

    if (successCount > 0 || skippedCount > 0) {
      const folderLabel = folderType === 'retouch' ? '02_Retouch' : '01_Anh_Goc';
      const skipNote = skippedCount > 0 ? ` (bỏ qua ${skippedCount} ảnh trùng tên)` : '';
      setBridgeFeedback(
        `Đã đẩy thành công ${successCount}/${files.length} ảnh vào thư mục ${folderLabel} của đơn ${targetRow.bookingCode}${skipNote}.`,
      );
    }
  };

  const handleRetryFailedUploads = async () => {
    const failedItems = uploadQueue.filter((q) => q.status === 'error' && q.file);
    if (failedItems.length === 0) return;
    setUploadQueue((prev) => prev.filter((q) => !(q.status === 'error' && q.file)));

    const groupedByOrder = new Map<string, { raw: File[]; retouch: File[] }>();
    failedItems.forEach((item) => {
      if (!item.file) return;
      const code = item.bookingCode || selectedCustomer?.bookingCode || '';
      if (!code) return;
      const bucket = groupedByOrder.get(code) ?? { raw: [], retouch: [] };
      bucket[item.folderType].push(item.file);
      groupedByOrder.set(code, bucket);
    });

    for (const [code, bucket] of groupedByOrder.entries()) {
      if (bucket.raw.length > 0) {
        await handleUploadFilesToDrive(bucket.raw, 'raw', code);
      }
      if (bucket.retouch.length > 0) {
        await handleUploadFilesToDrive(bucket.retouch, 'retouch', code);
      }
    }
  };

  const handleDropZone = (e: DragEvent<HTMLDivElement>, folderType: DrivePhotoKind) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverZone(null);
    void handleUploadFilesToDrive(e.dataTransfer.files, folderType);
  };

  const handleDeleteDrivePhoto = async (photo: GalleryPhoto) => {
    if (!selectedCustomer) return;
    const baseGallery = ensureLocalGalleryForRow(selectedCustomer);
    const nextPhotos = baseGallery.photos.filter((p) => p.id !== photo.id);
    onUpdateGallery(
      {
        ...baseGallery,
        photos: nextPhotos,
        updatedAtIso: new Date().toISOString(),
      },
      { skipCloudSync: bridgeAuthReady },
    );
    if (bridgeAuthReady) {
      try {
        await deletePhotoFromDriveViaWorker(selectedCustomer.bookingCode, photo.id);
      } catch (err) {
        setBridgeError(
          err instanceof Error ? err.message : 'Đã gỡ khỏi danh sách local nhưng chưa cập nhật Firestore.',
        );
      }
    }
  };

  // --- Portfolio / Hero Cover handlers (Tab 2) ---
  const handleFileUpload = async (
    file: File | undefined,
    onLoaded: (dataUrl: string) => void,
    maxDim = 1280,
  ) => {
    if (!file) return;
    setFormError(null);
    try {
      const compressed = await compressImageFile(file, maxDim, 0.82);
      onLoaded(compressed);
      setUploadNotice(
        'Đã tải ảnh từ thiết bị và lưu ngay. Mẹo: để đồng bộ sang mọi máy khách khác, hãy dán link Google Drive hoặc link từ Cloudflare Worker.',
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Không thể xử lý tệp ảnh.');
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setCategory('solo');
    setLocation('Châu Thành, An Giang');
    setExif('50mm · f/1.8 · Natural Light');
    setAspect('landscape');
    setImageUrl('');
    setFormError(null);
  };

  const handleSubmitPortfolio = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const normalized = normalizeImageUrl(imageUrl);
    if (!normalized) {
      setFormError('Hãy chọn tệp ảnh từ máy hoặc dán đường dẫn ảnh trước khi lưu.');
      return;
    }
    if (!title.trim()) {
      setFormError('Vui lòng nhập tiêu đề ngắn cho bức ảnh.');
      return;
    }
    const catLabel =
      CATEGORY_OPTIONS.find((c) => c.id === category)?.label || 'Solo & Portrait';

    if (editingId) {
      const existingItem = portfolio.find((p) => p.id === editingId);
      onUpdatePortfolioItem({
        ...(existingItem ?? {}),
        id: editingId,
        title: title.trim(),
        category,
        categoryLabel: catLabel,
        location: location.trim() || 'An Giang',
        exif: exif.trim() || 'Nostaldern · RAW',
        imageUrl: normalized,
        aspect,
      });
    } else {
      onAddPortfolioItem({
        id: `pf-${Date.now()}`,
        title: title.trim(),
        category,
        categoryLabel: catLabel,
        location: location.trim() || 'An Giang',
        exif: exif.trim() || 'Nostaldern · RAW',
        imageUrl: normalized,
        aspect,
      });
    }
    resetForm();
  };

  const startEditItem = (item: PortfolioItem) => {
    setEditingId(item.id);
    setTitle(item.title);
    setCategory(item.category);
    setLocation(item.location);
    setExif(item.exif);
    setAspect(item.aspect);
    setImageUrl(item.imageUrl);
    setFormError(null);
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= portfolio.length) return;
    const copy = [...portfolio];
    const [picked] = copy.splice(index, 1);
    copy.splice(target, 0, picked);
    onReorderPortfolio(copy);
  };

  return (
    <div className="space-y-6">
      {/* Sub-workspace Segmented Switcher & Non-Clipping Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
        <div
          role="tablist"
          aria-label="Khu vực quản lý ảnh"
          className="inline-flex w-fit items-center gap-1 rounded-xl bg-subtle p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'drive_clients'}
            onClick={() => setSubTab('drive_clients')}
            className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              subTab === 'drive_clients'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Giao ảnh Drive 5 TB ({customerRows.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'portfolio'}
            onClick={() => setSubTab('portfolio')}
            className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              subTab === 'portfolio'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Ảnh bìa &amp; Portfolio ({portfolio.length})
          </button>
        </div>

        {subTab === 'drive_clients' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono-num whitespace-nowrap text-ink-muted">
              {readyCount}/{customerRows.length} đơn có Drive
            </span>
            <button
              type="button"
              onClick={() => setShowBridgeConfig((v) => !v)}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-hairline bg-surface px-3 py-1.5 font-semibold text-ink hover:bg-subtle"
            >
              <KeyRound className="h-3.5 w-3.5 text-season" />
              {showBridgeConfig ? 'Ẩn Worker' : 'Kết nối Worker'}
            </button>
            {bridgeAuthReady && (
              <button
                type="button"
                onClick={handleSyncCloudGalleries}
                disabled={syncingCloud}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-hairline bg-surface px-3 py-1.5 font-semibold text-ink hover:bg-subtle disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingCloud ? 'animate-spin' : ''}`} />
                Đồng bộ Cloud
              </button>
            )}
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* TAB 1: GOOGLE DRIVE 5 TB CLIENT DELIVERY MANAGER                  */}
      {/* ================================================================= */}
      {subTab === 'drive_clients' && (
        <div className="space-y-5">
          {/* Worker Bridge Connection Panel (Persisted on Admin PC) */}
          {showBridgeConfig && (
            <div className="rounded-2xl border border-hairline bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-ink">
                    Cầu nối Cloudflare Worker &amp; Kho Google Drive 5 TB
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    Tự động lưu trên máy Admin này để lần sau mở lên không cần nhập lại.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className={`font-mono-num text-xs font-semibold ${
                      bridgeAuthReady
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {bridgeAuthReady
                      ? activeBridge.adminKey
                        ? 'Đã kết nối (Google Admin / Key)'
                        : 'Đã kết nối qua Google Admin'
                      : activeBridge.workerUrl
                        ? 'Cần đăng nhập Google Admin hoặc nhập Key'
                        : 'Chưa gắn URL Worker'}
                  </span>
                  {hasSavedCredentials && (
                    <button
                      type="button"
                      onClick={handleClearSavedBridge}
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                    >
                      <X className="h-3 w-3" />
                      Xóa khóa đã lưu
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label
                    htmlFor="bridge-worker-url"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    URL Cloudflare Worker
                  </label>
                  <input
                    id="bridge-worker-url"
                    type="url"
                    value={workerUrlInput}
                    onChange={(e) => handleWorkerUrlChange(e.target.value)}
                    placeholder="https://nostaldern-bridge-worker.<subdomain>.workers.dev"
                    className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                  />
                </div>
                <div>
                  <label
                    htmlFor="bridge-admin-key"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Header X-Admin-Key (lưu riêng trên máy Admin này)
                  </label>
                  <input
                    id="bridge-admin-key"
                    type="password"
                    value={adminKeyInput}
                    onChange={(e) => handleAdminKeyChange(e.target.value)}
                    placeholder="Nhập khóa trùng ADMIN_UPLOAD_KEY trên Cloudflare"
                    className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Feedback / Error Banners */}
          {bridgeFeedback && (
            <div
              role="status"
              className="flex items-start justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-200"
            >
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                {bridgeFeedback}
              </span>
              <button
                type="button"
                onClick={() => setBridgeFeedback(null)}
                className="shrink-0 font-semibold underline"
              >
                Ẩn
              </button>
            </div>
          )}

          {bridgeError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200"
            >
              <span>{bridgeError}</span>
              <button
                type="button"
                onClick={() => setBridgeError(null)}
                className="shrink-0 font-semibold underline"
              >
                Đóng
              </button>
            </div>
          )}

          {/* Master-Detail Split: Left = Customer Folder List, Right = Dual Dropzones & Thumbnail Grid */}
          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
            {/* LEFT: Customer List with Drive Folder Status */}
            <div className="rounded-2xl border border-hairline bg-surface p-4 xl:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-ink">Danh sách khách hàng</h2>
                <span className="font-mono-num text-[11px] text-ink-muted">
                  {filteredCustomers.length} đơn
                </span>
              </div>

              <div className="mt-3 space-y-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                  <input
                    type="search"
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    placeholder="Tìm mã đơn, tên khách, gói chụp..."
                    aria-label="Tìm khách hàng theo mã đơn hoặc tên"
                    className="w-full rounded-xl border border-hairline bg-canvas py-2 pr-3 pl-8 text-xs text-ink"
                  />
                </div>

                <div className="flex items-center gap-1 rounded-lg bg-subtle p-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setFolderFilter('all')}
                    className={`flex-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                      folderFilter === 'all' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary'
                    }`}
                  >
                    Tất cả ({customerRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFolderFilter('ready')}
                    className={`flex-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                      folderFilter === 'ready'
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary'
                    }`}
                  >
                    Có Drive ({readyCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFolderFilter('missing')}
                    className={`flex-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                      folderFilter === 'missing'
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary'
                    }`}
                  >
                    Chưa tạo ({missingCount})
                  </button>
                </div>
              </div>

              <div className="mt-3 max-h-[560px] overflow-y-auto border-t border-hairline">
                {filteredCustomers.length === 0 ? (
                  <p className="py-8 text-center text-xs text-ink-muted">
                    Không tìm thấy đơn khách hàng nào phù hợp.
                  </p>
                ) : (
                  filteredCustomers.map((row) => {
                    const isSelected =
                      selectedCustomer?.bookingCode.toUpperCase() === row.bookingCode.toUpperCase();
                    const isInitBusy = initializingCode === row.bookingCode;
                    return (
                      <div
                        key={row.bookingCode}
                        className={`border-b border-hairline px-2 py-3 transition-colors last:border-b-0 ${
                          isSelected ? 'rounded-xl bg-season-soft/70' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedCode(row.bookingCode)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 font-mono-num text-[11px] text-ink-muted">
                              <span className="font-bold text-ink">{row.bookingCode}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatDateVi(row.date)}</span>
                              <span aria-hidden="true">·</span>
                              <span>PIN {row.pin}</span>
                            </div>
                            <p className="mt-0.5 truncate text-sm font-semibold text-ink">
                              {row.customerName}
                            </p>
                            <p className="truncate text-xs text-ink-secondary">{row.packageName}</p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                              {row.driveReady ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                                  <FolderCheck className="h-3.5 w-3.5" />
                                  Đã tạo thư mục Drive
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
                                  <FolderPlus className="h-3.5 w-3.5" />
                                  Chưa tạo thư mục Drive
                                </span>
                              )}
                              <span aria-hidden="true" className="text-ink-muted">
                                ·
                              </span>
                              <span className="font-mono-num text-ink-muted">
                                {row.rawCount} gốc / {row.retouchCount} retouch
                              </span>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {!row.driveReady && (
                              <button
                                type="button"
                                disabled={isInitBusy}
                                onClick={() => void handleInitDriveFolder(row)}
                                aria-label={`Tạo thư mục Drive cho đơn ${row.bookingCode}`}
                                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-subtle disabled:opacity-50"
                              >
                                {isInitBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <FolderPlus className="h-3.5 w-3.5 text-season" />
                                )}
                                Tạo Drive
                              </button>
                            )}

                            {confirmDeleteCode === row.bookingCode ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleConfirmDeleteOrder(row.bookingCode)}
                                  className="rounded-lg bg-red-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-red-700"
                                >
                                  Xóa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCode(null)}
                                  className="rounded-lg border border-hairline bg-surface px-2 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle"
                                >
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCode(row.bookingCode)}
                                aria-label={`Xóa đơn ${row.bookingCode}`}
                                title={`Xóa đơn ${row.bookingCode}`}
                                className="rounded-lg border border-hairline bg-surface p-1.5 text-ink-muted hover:border-red-300 hover:text-red-700 dark:hover:border-red-700 dark:hover:text-red-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* RIGHT: Dual Drag-and-Drop Zones + Thumbnail Preview Grid */}
            <div className="space-y-5 xl:col-span-7">
              {!selectedCustomer ? (
                <div className="rounded-2xl border border-hairline bg-surface p-10 text-center">
                  <p className="text-sm font-semibold text-ink">Chưa có đơn khách hàng nào</p>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Tạo đơn mới ở mục Đơn đặt lịch để khởi tạo thư mục Google Drive 5 TB.
                  </p>
                </div>
              ) : (
                <>
                  {/* Selected Customer Header & Drive Folder Actions */}
                  <div className="rounded-2xl border border-hairline bg-surface p-5">
                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                      <div className="min-w-0">
                        <p className="font-mono-num text-xs text-season">
                          {selectedCustomer.bookingCode} · PIN {selectedCustomer.pin} · Định mức{' '}
                          {selectedCustomer.retouchQuota} retouch
                        </p>
                        <h3 className="mt-1 truncate text-lg font-semibold text-ink">
                          {selectedCustomer.customerName}
                        </h3>
                        <p className="mt-0.5 text-xs text-ink-secondary">
                          {selectedCustomer.driveReady ? (
                            <>
                              Thư mục:{' '}
                              <span className="font-mono-num text-ink">
                                Studio_Bookings/{selectedCustomer.bookingCode} -{' '}
                                {selectedCustomer.customerName}
                              </span>
                            </>
                          ) : (
                            'Đơn chưa khởi tạo cây thư mục trên kho Google Drive 5 TB.'
                          )}
                        </p>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {onOpenDppForCode && (
                          <button
                            type="button"
                            onClick={() => onOpenDppForCode(selectedCustomer.bookingCode)}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle"
                          >
                            <Camera className="h-3.5 w-3.5 text-season" />
                            Chỉnh RAW (DPP 4)
                          </button>
                        )}

                        {selectedCustomer.driveReady &&
                        sanitizeExternalHref(selectedCustomer.driveFolderUrl) ? (
                          <a
                            href={sanitizeExternalHref(selectedCustomer.driveFolderUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle"
                          >
                            Mở Drive
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        ) : (
                          <button
                            type="button"
                            disabled={initializingCode === selectedCustomer.bookingCode}
                            onClick={() => void handleInitDriveFolder(selectedCustomer)}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-3.5 py-2 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                          >
                            {initializingCode === selectedCustomer.bookingCode ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FolderPlus className="h-3.5 w-3.5" />
                            )}
                            Tạo thư mục Drive
                          </button>
                        )}

                        {confirmDeleteCode === `header-${selectedCustomer.bookingCode}` ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                handleConfirmDeleteOrder(selectedCustomer.bookingCode)
                              }
                              className="rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700"
                            >
                              Xác nhận xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCode(null)}
                              className="rounded-xl border border-hairline bg-canvas px-2.5 py-2 text-xs font-medium text-ink hover:bg-subtle"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteCode(`header-${selectedCustomer.bookingCode}`)
                            }
                            aria-label={`Xóa đơn ${selectedCustomer.bookingCode}`}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-2.5 py-2 text-xs font-semibold text-ink-muted hover:border-red-300 hover:text-red-700 dark:hover:border-red-700 dark:hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Xóa đơn
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 2 Side-by-Side Drag-and-Drop Multi-File Upload Zones */}
                    <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {/* ZONE 1: 01_Anh_Goc */}
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverZone('raw');
                        }}
                        onDragLeave={() => setDragOverZone((cur) => (cur === 'raw' ? null : cur))}
                        onDrop={(e) => handleDropZone(e, 'raw')}
                        className={`flex flex-col justify-between rounded-xl border border-dashed p-4 transition-colors ${
                          dragOverZone === 'raw'
                            ? 'border-season bg-season-soft'
                            : 'border-strong/30 bg-canvas'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-ink">
                              Vùng 1 · Ảnh gốc (01_Anh_Goc)
                            </span>
                            <span className="font-mono-num shrink-0 whitespace-nowrap text-[11px] text-ink-muted">
                              {selectedCustomer.rawCount} tệp
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                            Kéo-thả nhiều ảnh gốc lọc lỗi vào đây để khách vào Gallery chọn retouch
                            và tải file nguyên bản.
                          </p>
                        </div>

                        <label className="mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-xs font-semibold text-ink hover:bg-subtle">
                          <CloudUpload className="h-4 w-4 text-season" />
                          Chọn nhiều Ảnh gốc
                          <input
                            type="file"
                            accept="image/*,.cr2,.cr3,.nef,.arw,.dng"
                            multiple
                            className="sr-only"
                            onChange={(e) => {
                              void handleUploadFilesToDrive(e.target.files, 'raw');
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>

                      {/* ZONE 2: 02_Retouch */}
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverZone('retouch');
                        }}
                        onDragLeave={() =>
                          setDragOverZone((cur) => (cur === 'retouch' ? null : cur))
                        }
                        onDrop={(e) => handleDropZone(e, 'retouch')}
                        className={`flex flex-col justify-between rounded-xl border border-dashed p-4 transition-colors ${
                          dragOverZone === 'retouch'
                            ? 'border-season bg-season-soft'
                            : 'border-strong/30 bg-canvas'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-ink">
                              Vùng 2 · Ảnh Retouch (02_Retouch)
                            </span>
                            <span className="font-mono-num shrink-0 whitespace-nowrap text-[11px] text-ink-muted">
                              {selectedCustomer.retouchCount} tệp
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                            Kéo-thả nhiều ảnh đã chỉnh màu / hậu kỳ hoàn thiện để giao trả chất
                            lượng nguyên bản cho khách.
                          </p>
                        </div>

                        <label className="mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-season px-3.5 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90">
                          <Sparkles className="h-4 w-4" />
                          Chọn nhiều Ảnh Retouch
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="sr-only"
                            onChange={(e) => {
                              void handleUploadFilesToDrive(e.target.files, 'retouch');
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    {/* Active Upload Queue Progress */}
                    {uploadQueue.length > 0 && (
                      <div className="mt-4 border-t border-hairline pt-3">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                          <span className="font-semibold text-ink">
                            Tiến trình đẩy ảnh lên Drive 5 TB
                          </span>
                          <div className="flex items-center gap-3">
                            {uploadQueue.some((q) => q.status === 'error' && q.file) && (
                              <button
                                type="button"
                                onClick={() => void handleRetryFailedUploads()}
                                className="font-semibold text-season underline hover:opacity-80"
                              >
                                Thử lại file lỗi
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setUploadQueue([])}
                              className="underline hover:text-ink"
                            >
                              Xóa nhật ký
                            </button>
                          </div>
                        </div>
                        <ul className="mt-2 max-h-36 space-y-1.5 overflow-y-auto text-xs">
                          {uploadQueue.map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-1.5"
                            >
                              <span className="min-w-0 truncate font-mono-num text-[11px] text-ink">
                                [{item.bookingCode} ·{' '}
                                {item.folderType === 'retouch' ? '02_Retouch' : '01_Anh_Goc'}]{' '}
                                {item.filename}
                              </span>
                              <span
                                className={`shrink-0 font-mono-num text-[11px] font-semibold ${
                                  item.status === 'done'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : item.status === 'skipped'
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : item.status === 'error'
                                        ? 'text-red-700 dark:text-red-300'
                                        : 'text-season'
                                }`}
                              >
                                {item.status === 'uploading' && 'Đang tải lên...'}
                                {item.status === 'done' && 'Đã lưu Drive'}
                                {item.status === 'skipped' && (item.error || 'Bỏ qua (trùng)')}
                                {item.status === 'error' && (item.error || 'Lỗi')}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {/* Thumbnail Preview Grid Underneath Upload Zones */}
                  <div className="rounded-2xl border border-hairline bg-surface p-5">
                    <div className="flex flex-col gap-3 border-b border-hairline pb-3.5">
                      <div>
                        <h3 className="text-sm font-semibold text-ink">
                          Lưới xem trước ảnh của {selectedCustomer.customerName} (
                          {selectedPhotos.length})
                        </h3>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          Ảnh hiển thị trực tiếp từ Google Drive 5 TB qua Cloudflare Worker.
                        </p>
                      </div>

                      <div className="inline-flex w-fit max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-lg bg-subtle p-1 text-[11px]">
                        {(
                          [
                            { id: 'all', label: `Tất cả (${selectedPhotos.length})` },
                            { id: 'raw', label: `Ảnh gốc (${selectedCustomer.rawCount})` },
                            { id: 'retouch', label: `Retouch (${selectedCustomer.retouchCount})` },
                            {
                              id: 'selected',
                              label: `Khách chọn (${selectedPhotos.filter((p) => p.selected).length})`,
                            },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setPreviewFilter(tab.id)}
                            className={`whitespace-nowrap rounded-md px-2.5 py-1 font-semibold transition-colors ${
                              previewFilter === tab.id
                                ? 'bg-surface text-ink shadow-xs'
                                : 'text-ink-secondary hover:text-ink'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {visibleThumbnails.length === 0 ? (
                      <div className="mt-4 rounded-xl border border-dashed border-hairline bg-canvas p-8 text-center">
                        <ImagePlus className="mx-auto h-7 w-7 text-ink-muted opacity-50" />
                        <p className="mt-2 text-xs font-semibold text-ink">
                          Chưa có ảnh nào trong mục này
                        </p>
                        <p className="mt-1 text-xs text-ink-muted">
                          Kéo-thả ảnh vào Vùng 1 (Ảnh gốc) hoặc Vùng 2 (Ảnh Retouch) phía trên để
                          đẩy thẳng lên kho Drive 5 TB.
                        </p>
                      </div>
                    ) : (
                      <div className="mt-4 grid grid-cols-2 gap-3.5 sm:grid-cols-3">
                        {visibleThumbnails.map((photo) => {
                          const kind: DrivePhotoKind = photo.folderType ?? 'raw';
                          const thumbSrc = resolvePhotoPreviewUrl(photo, activeBridge.workerUrl);
                          const downloadHref = resolvePhotoDownloadUrl(
                            photo,
                            activeBridge.workerUrl,
                          );
                          const thumbKey = `${photo.id}:${thumbSrc}`;
                          const thumbBroken = failedThumbIds[thumbKey];
                          return (
                            <div
                              key={photo.id}
                              className="flex flex-col overflow-hidden rounded-xl border border-hairline bg-canvas"
                            >
                              <div className="relative aspect-[4/3] w-full overflow-hidden bg-subtle">
                                {thumbSrc && !thumbBroken ? (
                                  <img
                                    src={thumbSrc}
                                    alt={photo.filename}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    onError={() =>
                                      setFailedThumbIds((prev) => ({ ...prev, [thumbKey]: true }))
                                    }
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-full flex-col items-center justify-center p-3 text-center text-[11px] text-ink-muted">
                                    <ImagePlus className="h-5 w-5 opacity-45" />
                                    <span className="mt-1 truncate font-mono-num">
                                      {photo.filename}
                                    </span>
                                  </div>
                                )}
                                {photo.selected && (
                                  <span
                                    title="Khách đã thả tim chọn retouch"
                                    className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-season shadow-xs"
                                  >
                                    <Heart className="h-3.5 w-3.5" fill="currentColor" />
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-1 flex-col justify-between p-2.5 text-[11px]">
                                <div>
                                  <p className="truncate font-mono-num font-bold text-ink">
                                    {photo.filename}
                                  </p>
                                  <p className="mt-0.5 text-ink-muted">
                                    <span
                                      className={
                                        kind === 'retouch'
                                          ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                                          : 'text-ink-secondary'
                                      }
                                    >
                                      {kind === 'retouch' ? '02_Retouch' : '01_Anh_Goc'}
                                    </span>
                                    {photo.sizeBytes ? (
                                      <>
                                        <span aria-hidden="true"> · </span>
                                        <span className="font-mono-num">
                                          {formatFileSize(photo.sizeBytes)}
                                        </span>
                                      </>
                                    ) : null}
                                  </p>
                                  {photo.note && (
                                    <p className="mt-1 line-clamp-2 italic text-ink-secondary">
                                      “{photo.note}”
                                    </p>
                                  )}
                                </div>

                                <div className="mt-2.5 flex items-center justify-between border-t border-hairline pt-2">
                                  <a
                                    href={downloadHref}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-semibold text-season hover:underline"
                                  >
                                    Tải gốc
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteDrivePhoto(photo)}
                                    aria-label={`Gỡ ảnh ${photo.filename} khỏi đơn ${selectedCustomer.bookingCode}`}
                                    className="rounded-md p-1 text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: HERO COVER & WEBSITE PORTFOLIO MANAGER (EXISTING)          */}
      {/* ================================================================= */}
      {subTab === 'portfolio' && (
        <div className="space-y-8">
          {uploadNotice && (
            <div className="flex items-start justify-between gap-3 rounded-xl border border-hairline bg-season-soft px-4 py-3 text-xs text-ink">
              <p>{uploadNotice}</p>
              <button
                type="button"
                onClick={() => setUploadNotice(null)}
                className="shrink-0 font-semibold text-season underline"
              >
                Ẩn
              </button>
            </div>
          )}

          {/* 1. HERO COVER PHOTO */}
          <div className="rounded-2xl border border-hairline bg-surface p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-ink">1. Ảnh bìa Trang chủ (Hero Cover)</h2>
                <p className="mt-1 text-xs text-ink-secondary">
                  Tải ảnh chụp thật của bạn từ máy tính/điện thoại hoặc dán link Google Drive. Nếu
                  để trống, Trang chủ hiển thị khung studio tối giản kèm logo NL của bạn.
                </p>
              </div>
              {siteContent.heroCoverUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setHeroUrlInput('');
                    onUpdateSiteContent({ ...siteContent, heroCoverUrl: '' });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Xóa ảnh bìa
                </button>
              )}
            </div>

            <div className="mt-5 grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-hairline bg-canvas">
                  {siteContent.heroCoverUrl ? (
                    <img
                      src={sanitizeImageSrc(siteContent.heroCoverUrl)}
                      alt="Xem trước ảnh bìa Trang chủ"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center p-4 text-center text-xs text-ink-muted">
                      <ImagePlus className="h-7 w-7 opacity-45" />
                      <p className="mt-2 font-medium text-ink">Chưa gắn ảnh bìa</p>
                      <p className="mt-0.5 text-[11px]">Đang dùng khung logo NL tối giản</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-3 lg:col-span-8">
                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-season px-4 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90">
                    <Upload className="h-4 w-4" />
                    Chọn ảnh từ máy
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) =>
                        void handleFileUpload(e.target.files?.[0], (url) => {
                          setHeroUrlInput('');
                          onUpdateSiteContent({ ...siteContent, heroCoverUrl: url });
                        })
                      }
                    />
                  </label>
                  <span className="text-xs text-ink-muted">
                    hoặc dán link ảnh / Google Drive bên dưới
                  </span>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="url"
                    value={heroUrlInput}
                    onChange={(e) => setHeroUrlInput(e.target.value)}
                    placeholder="https://drive.google.com/file/d/... hoặc link ảnh https://..."
                    aria-label="Đường dẫn ảnh bìa Trang chủ"
                    className="flex-1 rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-xs text-ink"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = normalizeImageUrl(heroUrlInput);
                      onUpdateSiteContent({ ...siteContent, heroCoverUrl: clean });
                      setHeroUrlInput(clean);
                    }}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-xs font-semibold text-ink hover:bg-subtle"
                  >
                    <Check className="h-4 w-4" />
                    Lưu link ảnh bìa
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 2. PORTFOLIO MANAGER */}
          <div className="rounded-2xl border border-hairline bg-surface p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline pb-4">
              <div>
                <h2 className="text-lg font-semibold text-ink">
                  2. Kho ảnh Portfolio thực tế ({portfolio.length} ảnh)
                </h2>
                <p className="mt-1 text-xs text-ink-secondary">
                  Thêm ảnh chụp thật của bạn để hiện ngay ở mục Selected Works trên Trang chủ.
                </p>
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-semibold text-season underline"
                >
                  Hủy chỉnh sửa — Thêm ảnh mới
                </button>
              )}
            </div>

            <form
              onSubmit={handleSubmitPortfolio}
              className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12"
            >
              <div className="space-y-3 lg:col-span-4">
                <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-hairline bg-canvas">
                  {imageUrl ? (
                    <img
                      src={normalizeImageUrl(imageUrl)}
                      alt="Xem trước ảnh Portfolio"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center p-4 text-center text-xs text-ink-muted">
                      <ImagePlus className="h-7 w-7 opacity-45" />
                      <p className="mt-2 font-medium text-ink">Xem trước ảnh mới</p>
                      <p className="mt-0.5 text-[11px]">Chọn file hoặc dán link ảnh bên phải</p>
                    </div>
                  )}
                </div>

                <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-strong/40 bg-canvas px-4 py-2.5 text-xs font-semibold text-ink hover:bg-subtle">
                  <Upload className="h-4 w-4 text-season" />
                  Tải ảnh từ máy tính / điện thoại
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) =>
                      void handleFileUpload(e.target.files?.[0], (url) => setImageUrl(url))
                    }
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:col-span-8">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="pf-image-url"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Đường dẫn ảnh (URL trực tiếp hoặc link chia sẻ Google Drive)
                  </label>
                  <div className="mt-1 flex items-center gap-2">
                    <Link2 className="h-4 w-4 shrink-0 text-ink-muted" />
                    <input
                      id="pf-image-url"
                      type="text"
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="https://drive.google.com/file/d/... hoặc tự điền khi chọn file"
                      className="w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="pf-title" className="block text-xs font-medium text-ink-secondary">
                    Tiêu đề bức ảnh *
                  </label>
                  <input
                    id="pf-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="VD: Áo dài trắng sân trường THPT Châu Thành"
                    className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                  />
                </div>

                <div>
                  <label
                    htmlFor="pf-category"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Danh mục lọc
                  </label>
                  <select
                    id="pf-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as PackageCategory)}
                    className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                  >
                    {CATEGORY_OPTIONS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="pf-location"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Địa điểm chụp
                  </label>
                  <input
                    id="pf-location"
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="VD: Long Xuyên, An Giang"
                    className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                  />
                </div>

                <div>
                  <label htmlFor="pf-exif" className="block text-xs font-medium text-ink-secondary">
                    Thông số máy (EXIF)
                  </label>
                  <input
                    id="pf-exif"
                    type="text"
                    value={exif}
                    onChange={(e) => setExif(e.target.value)}
                    placeholder="50mm · f/1.8 · Ánh sáng tự nhiên"
                    className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                  />
                </div>

                <div className="flex items-end justify-between gap-3 sm:col-span-2">
                  <div className="flex items-center gap-2 text-xs text-ink-secondary">
                    <span>Khung ảnh:</span>
                    <button
                      type="button"
                      onClick={() => setAspect('landscape')}
                      className={`rounded-lg border px-2.5 py-1.5 font-medium ${
                        aspect === 'landscape'
                          ? 'border-season bg-season-soft text-ink'
                          : 'border-hairline bg-canvas'
                      }`}
                    >
                      Ngang (4:3)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAspect('portrait')}
                      className={`rounded-lg border px-2.5 py-1.5 font-medium ${
                        aspect === 'portrait'
                          ? 'border-season bg-season-soft text-ink'
                          : 'border-hairline bg-canvas'
                      }`}
                    >
                      Dọc (3:4)
                    </button>
                  </div>

                  <button
                    type="submit"
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-5 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90"
                  >
                    {editingId ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    {editingId ? 'Cập nhật ảnh' : 'Thêm vào Portfolio'}
                  </button>
                </div>

                {formError && (
                  <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-300 sm:col-span-2">
                    {formError}
                  </p>
                )}
              </div>
            </form>

            <div className="mt-8 border-t border-hairline pt-6">
              {portfolio.length === 0 ? (
                <div className="rounded-xl border border-dashed border-hairline bg-canvas p-8 text-center">
                  <p className="text-sm font-semibold text-ink">Chưa có ảnh nào trong Portfolio</p>
                  <p className="mt-1 text-xs text-ink-muted">
                    Tải những bức ảnh chụp thật đầu tiên của bạn bằng biểu mẫu phía trên.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {portfolio.map((item, idx) => (
                    <div
                      key={item.id}
                      className="flex flex-col overflow-hidden rounded-xl border border-hairline bg-canvas"
                    >
                      <div className="aspect-[4/3] w-full overflow-hidden bg-subtle">
                        <img
                          src={sanitizeImageSrc(item.imageUrl)}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="flex flex-1 flex-col justify-between p-3.5 text-xs">
                        <div>
                          <p className="text-[11px] text-ink-muted">
                            {item.categoryLabel} · {item.location}
                          </p>
                          <p className="mt-0.5 text-sm font-semibold text-ink">{item.title}</p>
                          <p className="font-mono-num mt-0.5 text-[11px] text-ink-muted">
                            {item.exif}
                          </p>
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-hairline pt-2.5">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => moveItem(idx, -1)}
                              disabled={idx === 0}
                              aria-label={`Đưa ảnh ${item.title} lên trước`}
                              className="rounded-lg border border-hairline bg-surface p-1.5 text-ink disabled:opacity-40"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveItem(idx, 1)}
                              disabled={idx === portfolio.length - 1}
                              aria-label={`Đưa ảnh ${item.title} xuống sau`}
                              className="rounded-lg border border-hairline bg-surface p-1.5 text-ink disabled:opacity-40"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => startEditItem(item)}
                              aria-label={`Sửa ảnh ${item.title}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 font-medium text-ink hover:bg-subtle"
                            >
                              <Pencil className="h-3 w-3" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (editingId === item.id) {
                                  resetForm();
                                }
                                onDeletePortfolioItem(item.id);
                              }}
                              aria-label={`Xóa ảnh ${item.title}`}
                              className="rounded-lg border border-hairline bg-surface p-1.5 text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
