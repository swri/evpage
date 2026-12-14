'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  getEventBySlug,
  getOrganizationSettings,
  createRegistration,
  calculateRegistrationAmount,
  remainingSlots,
  buildWhatsAppLink,
} from '@/lib/store';
import {
  formatRupiah,
  formatIndoDate,
  formatTicketCode,
  formatEventDateTime,
} from '@/lib/utils';
import { downloadTicketImage } from '@/lib/ticket-canvas';
import { logger } from '@/lib/logger';
import { EventItem, OrganizationSettings, Registration } from '@/types';
import { EventInfoCards } from '@/components/event/event-info-cards';
import { resolveCardOrder, InfoCardId } from '@/lib/info-cards';
import { DynamicFormField } from '@/components/form/dynamic-form-field';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { AppLogo } from '@/components/ui/app-logo';
import { EventBannerImage } from '@/components/ui/event-banner-image';
import { useToast } from '@/components/ui/toast-context';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Check,
  MessageSquare,
  AlertTriangle,
  Upload,
  CreditCard,
  QrCode,
  FileText,
  Search,
  ExternalLink,
  Download,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { RegistrationFormSkeleton } from '@/components/ui/skeleton';
import { PROOF_ACCEPT, storePaymentProof, validateProofFile, deletePaymentProof } from '@/lib/payment-proof';
import { formatDescriptionText } from '@/lib/links';

/** Empty answers matching the form schema (repeaters start with their minimum rows). */
function initialAnswersFor(evt: EventItem | null): Record<string, unknown> {
  const initialAnswers: Record<string, unknown> = {};
  evt?.form_schema.forEach((field) => {
    if (field.type === 'repeater') {
      const minRows = field.validation?.min ?? 1;
      const rows: Record<string, string>[] = [];
      for (let i = 0; i < minRows; i++) {
        const rowObj: Record<string, string> = {};
        field.subFields?.forEach((sf) => {
          rowObj[sf.id] = '';
        });
        rows.push(rowObj);
      }
      initialAnswers[field.id] = rows;
    } else if (field.type === 'checkbox') {
      initialAnswers[field.id] = [];
    } else {
      initialAnswers[field.id] = '';
    }
  });
  return initialAnswers;
}

interface EventRegistrationProps {
  slug: string;
  /**
   * true when the server already loaded the event (Supabase mode). In demo
   * mode the data lives in this browser's localStorage, so the client loads it.
   */
  preloaded: boolean;
  initialEvent: EventItem | null;
  initialSettings: OrganizationSettings | null;
}

export function EventRegistrationClient({ slug, preloaded, initialEvent, initialSettings }: EventRegistrationProps) {
  const { toast } = useToast();

  const [event, setEvent] = useState<EventItem | null>(initialEvent);
  const [orgSettings, setOrgSettings] = useState<OrganizationSettings | null>(initialSettings);
  const [loading, setLoading] = useState(!preloaded);

  // Form State
  const [answers, setAnswers] = useState<Record<string, unknown>>(() => initialAnswersFor(initialEvent));
  const [paymentMode, setPaymentMode] = useState<'now' | 'later'>('now');
  const [paymentProof, setPaymentProof] = useState<string | null>(null);
  const [paymentProofName, setPaymentProofName] = useState<string>('');
  const [paymentProofFile, setPaymentProofFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // What the submit is doing right now, shown under the button
  const [submitStep, setSubmitStep] = useState('');

  // Anti-spam Honeypot
  const [honeypot, setHoneypot] = useState('');

  // Success State
  const [createdRegistration, setCreatedRegistration] = useState<Registration | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedAccNumber, setCopiedAccNumber] = useState(false);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [isDownloadingProof, setIsDownloadingProof] = useState(false);

  useEffect(() => {
    if (preloaded) return;
    async function loadEventData() {
      try {
        const evt = await getEventBySlug(slug);
        const settings = await getOrganizationSettings(evt?.organization_id);
        setEvent(evt);
        setOrgSettings(settings);
        setAnswers(initialAnswersFor(evt));
      } catch (err) {
        logger.error('registration', 'Error loading event:', err);
      } finally {
        setLoading(false);
      }
    }
    loadEventData();
  }, [slug, preloaded]);

  if (loading) return <RegistrationFormSkeleton />;

  if (!event) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-[#fafaf9] dark:bg-[#09090b] text-center">
        <AlertTriangle className="h-12 w-12 text-amber-500 mb-3" />
        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
          Event Tidak Ditemukan
        </h1>
        <p className="mt-2 text-sm text-neutral-500 max-w-md">
          Tautan pendaftaran mungkin salah, telah kedaluwarsa, atau event telah dihapus oleh panitia.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Kembali ke Halaman Utama</span>
        </Link>
      </div>
    );
  }

  // Drafts are not published yet; createRegistration rejects anything but 'open'
  const isClosed = event.status !== 'open';
  const isDeadlinePassed =
    event.registration_deadline && new Date(event.registration_deadline) < new Date();
  // Same rule as createRegistration / create_registration_atomic: rejected ones free their slot
  // null = unlimited; unit depends on quota_mode (forms or people)
  const remainingQuota = remainingSlots(event);
  const quotaUnit = event.quota_mode === 'participant' ? 'peserta' : 'slot';
  const isQuotaFull = remainingQuota === 0;
  // A full event with a waitlist keeps the form open; entries are queued
  const joinsWaitlist = isQuotaFull && !!event.waitlist_enabled;
  const registrationBlocked = isQuotaFull && !joinsWaitlist;

  const totalCost = calculateRegistrationAmount(event, answers);

  // Handle Proof Upload
  const handleProofUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const problem = validateProofFile(file);
    if (problem) {
      toast({ type: 'error', title: 'Berkas Tidak Valid', message: problem });
      return;
    }

    setPaymentProofName(file.name);
    setPaymentProofFile(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setPaymentProof(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  // Client Validation
  const validateForm = () => {
    const newErrors: Record<string, string> = {};

    // Validate all dynamic fields uniformly (Google Form style)
    event.form_schema.forEach((field) => {
      const val = answers[field.id];
      const isReq = field.validation?.required;

      if (field.type === 'repeater') {
        const rows = Array.isArray(val) ? val : [];
        const min = field.validation?.min ?? 1;
        if (rows.length < min) {
          newErrors[field.id] = `Minimal harus mengisi ${min} ${field.label}.`;
        }
        // Check required subfields
        rows.forEach((row, rIdx) => {
          field.subFields?.forEach((sf) => {
            if (sf.validation?.required && (!row[sf.id] || String(row[sf.id]).trim() === '')) {
              newErrors[`${field.id}_${rIdx}_${sf.id}`] = `${sf.label} baris #${rIdx + 1} wajib diisi.`;
            }
          });
        });
      } else if (field.type === 'checkbox') {
        if (isReq && (!Array.isArray(val) || val.length === 0)) {
          newErrors[field.id] = `${field.label} wajib dicentang.`;
        }
      } else if (field.type === 'email') {
        if (isReq && (!val || String(val).trim() === '')) {
          newErrors[field.id] = `${field.label} wajib diisi.`;
        } else if (val && String(val).trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(val).trim())) {
          newErrors[field.id] = `Format ${field.label} tidak valid.`;
        }
      } else if (field.type === 'phone') {
        if (isReq && (!val || String(val).trim() === '')) {
          newErrors[field.id] = `${field.label} wajib diisi.`;
        } else if (val && String(val).trim() && !/^[0-9+\-\s]{8,16}$/.test(String(val).trim())) {
          newErrors[field.id] = `Format ${field.label} tidak valid (8-16 digit angka).`;
        }
      } else if (isReq && (val === undefined || val === null || String(val).trim() === '')) {
        newErrors[field.id] = `${field.label} wajib diisi.`;
      }
    });

    const allowPayLater =
      (event.type_config as { allow_pay_later?: boolean } | undefined)?.allow_pay_later !== false;
    // Payment proof validation if not free, not waitlisted, and paying now
    if (totalCost > 0 && !paymentProof && !joinsWaitlist && (!allowPayLater || paymentMode === 'now')) {
      newErrors['payment_proof'] = 'Harap unggah bukti pembayaran transfer / QRIS, atau pilih opsi Bayar Nanti.';
    }

    setErrors(newErrors);
    return newErrors;
  };

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    // Check honeypot anti-spam
    if (honeypot) {
      console.warn('Spam submission detected by honeypot');
      return;
    }

    const formErrors = validateForm();
    if (Object.keys(formErrors).length > 0) {
      toast({
        type: 'error',
        title: 'Formulir Belum Lengkap',
        message: 'Mohon periksa kembali isian formulir yang ditandai merah.',
      });
      // Scroll to first error (state from setErrors is not visible until the next render)
      const firstErrorKey = Object.keys(formErrors)[0];
      const errorElement = document.getElementById(firstErrorKey);
      if (errorElement) {
        errorElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    setIsSubmitting(true);
    let paymentProofPath: string | undefined;
    try {
      // Auto-detect contact info for ticket lookup & WhatsApp notifications
      const phoneField = event.form_schema.find(
        (f) =>
          f.type === 'phone' ||
          /phone|wa|whatsapp/i.test(f.id) ||
          /whatsapp|telepon|hp/i.test(f.label)
      );
      const emailField = event.form_schema.find(
        (f) => f.type === 'email' || /email/i.test(f.id) || /email/i.test(f.label)
      );
      const nameField =
        event.form_schema.find(
          (f) => /name|nama|pic|leader|ketua/i.test(f.id) || /nama/i.test(f.label)
        ) || event.form_schema.find((f) => f.type === 'text');

      const detectedName =
        (nameField && answers[nameField.id] ? String(answers[nameField.id]).trim() : '') ||
        Object.values(answers).find((v): v is string => typeof v === 'string' && v.trim().length > 0) ||
        'Pendaftar';
      const detectedPhone =
        (phoneField && answers[phoneField.id] ? String(answers[phoneField.id]).trim() : '') || '-';
      const detectedEmail =
        (emailField && answers[emailField.id] ? String(answers[emailField.id]).trim() : '') || '-';

      const allowPayLater =
        (event.type_config as { allow_pay_later?: boolean } | undefined)?.allow_pay_later !== false;
      const shouldUploadProof = (!allowPayLater || paymentMode === 'now') && paymentProof && paymentProofFile;

      if (shouldUploadProof) {
        setSubmitStep('Mengunggah bukti pembayaran…');
        // Uploaded to private storage in Supabase mode, inline data URL in demo mode
        paymentProofPath = await storePaymentProof(event.id, paymentProofFile, paymentProof);
      }

      setSubmitStep('Menyimpan pendaftaran…');
      const newRegistration = await createRegistration({
        event_id: event.id,
        answers,
        contact_name: detectedName,
        contact_phone: detectedPhone,
        contact_email: detectedEmail,
        payment_proof_path: paymentProofPath,
      });

      setCreatedRegistration(newRegistration);

      // Trigger Confetti Celebration
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
      });

      const cleanNewCode = formatTicketCode(newRegistration.code);
      toast({
        type: 'success',
        title: 'Pendaftaran Berhasil!',
        message: `Kode Anda: ${cleanNewCode}. Silakan konfirmasi via WhatsApp.`,
      });

      // Scroll to top
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: unknown) {
      if (paymentProofPath) {
        await deletePaymentProof(paymentProofPath).catch(() => {});
      }
      const message = err instanceof Error ? err.message : 'Terjadi kesalahan sistem saat menyimpan pendaftaran.';
      toast({
        type: 'error',
        title: 'Pendaftaran Gagal',
        message,
      });
    } finally {
      setIsSubmitting(false);
      setSubmitStep('');
    }
  };

  // WhatsApp Link for Confirmation
  // No dummy fallback: a fake number would route payment proofs to a stranger
  const waAdminPhone = orgSettings?.wa_number || '';
  const isPayLaterSuccess = Boolean(
    createdRegistration &&
      createdRegistration.status === 'pending' &&
      createdRegistration.total_amount > 0 &&
      !createdRegistration.payment_proof_path
  );
  const waLink = createdRegistration
    ? buildWhatsAppLink(waAdminPhone, event.wa_template, {
      event: event.title,
      kode: formatTicketCode(createdRegistration.code),
      nama: createdRegistration.contact_name,
      total: formatRupiah(createdRegistration.total_amount),
      bukti: isPayLaterSuccess
        ? 'Belum transfer (Bayar nanti)'
        : paymentProofName
        ? `Bukti terlampir (${paymentProofName})`
        : 'Bukti terunggah di sistem',
    })
    : '#';

  // Copy registration code
  const handleCopyCode = () => {
    if (!createdRegistration) return;
    const clean = formatTicketCode(createdRegistration.code);
    navigator.clipboard.writeText(clean);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
    toast({
      type: 'info',
      message: 'Kode pendaftaran berhasil disalin ke clipboard!',
    });
  };

  // Copy bank account number
  const handleCopyAccNumber = () => {
    const acc = orgSettings?.payment_info.account_number;
    if (!acc) return;
    navigator.clipboard.writeText(acc);
    setCopiedAccNumber(true);
    setTimeout(() => setCopiedAccNumber(false), 2000);
    toast({
      type: 'info',
      message: 'Nomor rekening panitia berhasil disalin!',
    });
  };

  // Copy transfer amount
  const handleCopyAmount = () => {
    navigator.clipboard.writeText(String(totalCost));
    setCopiedAmount(true);
    setTimeout(() => setCopiedAmount(false), 2000);
    toast({
      type: 'info',
      message: 'Nominal transfer berhasil disalin!',
    });
  };

  // Download registration proof PNG
  const handleDownloadProof = async () => {
    if (!createdRegistration || !event) return;
    setIsDownloadingProof(true);
    try {
      await downloadTicketImage({
        type: 'proof',
        eventTitle: event.title,
        organizerName: event.organizer_name || orgSettings?.name || 'Panitia Acara',
        location: event.location,
        startsAtFormatted: event.starts_at ? formatEventDateTime(event.starts_at) : undefined,
        contactName: createdRegistration.contact_name,
        code: formatTicketCode(createdRegistration.code),
        statusLabel:
          createdRegistration.status === 'waitlisted'
            ? 'DAFTAR TUNGGU / WAITLIST (Bukan Tiket Masuk)'
            : isPayLaterSuccess
            ? 'BELUM BAYAR / BAYAR NANTI (Bukan Tiket Masuk)'
            : 'MENUNGGU VERIFIKASI (Bukan Tiket Masuk)',
      });
    } catch (err) {
      logger.error('proof-download', 'Gagal mengunduh bukti pendaftaran:', err);
      toast({
        type: 'error',
        message: 'Gagal mengunduh bukti pendaftaran. Silakan coba lagi atau screenshot layar ini.',
      });
    } finally {
      setIsDownloadingProof(false);
    }
  };

  return (
    <div className={`min-h-screen flex flex-col bg-[#fafaf9] dark:bg-[#09090b] ${preloaded ? '' : 'animate-in fade-in'}`}>
      {/* Header with Monochrome EVP Logo */}
      <header className="sticky top-0 z-40 w-full border-b border-neutral-200/80 bg-white/80 backdrop-blur-md dark:border-neutral-800 dark:bg-neutral-900/80">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="hover:opacity-90 transition-opacity">
            <AppLogo size="sm" subtitle={orgSettings?.name || 'Event Platform'} />
          </Link>

          <div className="flex items-center gap-3">
            <Link
              href={`/e/${slug}/teams`}
              className="text-xs text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 transition-colors"
            >
              Pembagian Tim
            </Link>
            <Link
              href="/status"
              className="text-xs text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 transition-colors"
            >
              Cek Tiket
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        {/* SUCCESS VIEW */}
        {createdRegistration ? (
          <div className="space-y-8 animate-in fade-in duration-300">
            {/* Success Card */}
            <div className="rounded-2xl border border-emerald-200/90 bg-white p-4 sm:p-8 shadow-sm dark:border-emerald-900/80 dark:bg-neutral-900">
              <div className="flex items-center gap-3 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-8 w-8 shrink-0" />
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
                    Pendaftaran Berhasil Dikirim!
                  </h1>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Data Anda telah tersimpan secara resmi di sistem kami.
                  </p>
                </div>
              </div>

              {/* Code Box */}
              <div className="mt-5 rounded-2xl border border-neutral-200/90 bg-neutral-50/80 p-4 sm:p-5 dark:border-neutral-800 dark:bg-neutral-850/60">
                <div className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  Kode Pendaftaran Unik Anda
                </div>

                {/* Code & Copy Button */}
                <div className="mt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
                  <div className="font-mono text-xl sm:text-2xl font-extrabold tracking-wider text-neutral-900 dark:text-neutral-50 break-all select-all">
                    {formatTicketCode(createdRegistration.code)}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleCopyCode}
                    className="h-8 text-xs gap-1.5 shrink-0 self-start sm:self-auto bg-white hover:bg-neutral-100 dark:bg-neutral-800 dark:hover:bg-neutral-700 border-neutral-300 dark:border-neutral-700 cursor-pointer shadow-2xs active:scale-95"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>Kode Tersalin!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Salin Kode</span>
                      </>
                    )}
                  </Button>
                </div>

                {/* Status Badge & Helper Text */}
                <div className="mt-3.5 pt-3 border-t border-neutral-200/70 dark:border-neutral-700/60 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
                  <div className="shrink-0">
                    {createdRegistration.status === 'waitlisted' ? (
                      <Badge variant="info">Daftar Tunggu</Badge>
                    ) : isPayLaterSuccess ? (
                      <Badge
                        variant="outline"
                        className="border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-300"
                      >
                        Belum Bayar (Bayar Nanti)
                      </Badge>
                    ) : (
                      <Badge variant="warning">Menunggu Verifikasi</Badge>
                    )}
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    {createdRegistration.status === 'waitlisted'
                      ? 'Kuota sedang penuh. Panitia akan menghubungi Anda bila ada slot kosong; jangan transfer dulu.'
                      : isPayLaterSuccess
                      ? `Slot Anda sudah tercatat. Segera transfer ${formatRupiah(createdRegistration.total_amount)} dan kirim bukti bayar ke WhatsApp panitia agar E-Tiket dapat diaktifkan.`
                      : 'Panitia akan memeriksa pembayaran & berkas Anda'}
                  </p>
                </div>

                {/* Important notice on tracking info */}
                <div className="mt-3.5 rounded-xl border border-blue-200/70 bg-blue-50/60 p-3.5 text-xs leading-relaxed text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-200">
                  💡 <strong>Catatan:</strong> Simpan <strong>Kode Pendaftaran</strong> dan <strong>Nomor WhatsApp</strong> Anda. Keduanya digunakan bersama untuk memeriksa status verifikasi dan mengunduh E-Tiket di halaman <strong>Cek Tiket</strong>.
                </div>

                {/* Download Proof Button */}
                <div className="mt-4 pt-3.5 border-t border-neutral-200/80 dark:border-neutral-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      Simpan Bukti Pendaftaran
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      {createdRegistration.status === 'waitlisted'
                        ? 'Status: Daftar tunggu / Waitlist (bukan tiket masuk)'
                        : isPayLaterSuccess
                        ? 'Status: Belum bayar / Bayar nanti (bukan tiket masuk)'
                        : 'Status: Menunggu verifikasi (bukan tiket masuk)'}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleDownloadProof}
                    disabled={isDownloadingProof}
                    className="w-full sm:w-auto text-xs h-8 gap-1.5 border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-700 cursor-pointer shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{isDownloadingProof ? 'Menyiapkan...' : 'Unduh Bukti Pendaftaran (PNG)'}</span>
                  </Button>
                </div>
              </div>

              {/* Success Message from Admin */}
              {event.success_message && (
                <div className="mt-6 rounded-xl border border-neutral-200/70 bg-neutral-50/80 p-4 text-xs sm:text-sm text-neutral-700 dark:border-neutral-800 dark:bg-neutral-850 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                  {event.success_message}
                </div>
              )}

              {/* WhatsApp Action Button */}
              <div className="mt-8 border-t border-neutral-200 pt-6 dark:border-neutral-800">
                {waAdminPhone.trim() ? (
                  <>
                    <div className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
                      Langkah Terakhir: Klik tombol di bawah untuk mengirim konfirmasi dan bukti bayar langsung ke WhatsApp Panitia:
                    </div>
                    <a
                      href={waLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3.5 text-sm font-semibold text-white shadow-md hover:bg-emerald-700 active:scale-[0.99] transition-all"
                    >
                      <MessageSquare className="h-4 w-4" />
                      <span>Konfirmasi via WhatsApp Panitia</span>
                      <ExternalLink className="h-3.5 w-3.5 opacity-80" />
                    </a>
                  </>
                ) : (
                  <div className="rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 text-center text-xs text-neutral-600 dark:border-neutral-800 dark:bg-neutral-800/40 dark:text-neutral-400">
                    Pendaftaran Anda telah tercatat. Silakan pantau status verifikasi di halaman <strong>Cek Tiket</strong> atau hubungi panitia melalui kanal resmi acara.
                  </div>
                )}
              </div>

              {/* Registration Summary */}
              <div className="mt-8 border-t border-neutral-200 pt-6 dark:border-neutral-800">
                <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-4">
                  Ringkasan Data Pendaftaran
                </h3>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs">
                  <div>
                    <dt className="text-neutral-500">Event</dt>
                    <dd className="font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">
                      {event.title}
                    </dd>
                  </div>
                  {event.organizer_name && (
                    <div>
                      <dt className="text-neutral-500">Penyelenggara</dt>
                      <dd className="font-medium text-neutral-900 dark:text-neutral-100 mt-0.5">
                        {event.organizer_name}
                      </dd>
                    </div>
                  )}
                  {event.location && (
                    <div className="sm:col-span-2">
                      <dt className="text-neutral-500">Lokasi Pertandingan</dt>
                      <dd className="font-medium text-neutral-900 dark:text-neutral-100 mt-0.5 break-words">
                        {event.location}
                      </dd>
                    </div>
                  )}
                  {event.starts_at && (
                    <div>
                      <dt className="text-neutral-500">Waktu Bermain</dt>
                      <dd className="font-medium text-neutral-900 dark:text-neutral-100 mt-0.5">
                        {formatEventDateTime(event.starts_at)}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-neutral-500">Total Biaya</dt>
                    <dd className="font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">
                      {totalCost === 0 ? 'Gratis' : formatRupiah(createdRegistration.total_amount)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">Nama Kontak</dt>
                    <dd className="font-medium text-neutral-900 dark:text-neutral-100 mt-0.5">
                      {createdRegistration.contact_name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">Nomor WhatsApp</dt>
                    <dd className="font-medium text-neutral-900 dark:text-neutral-100 mt-0.5">
                      {createdRegistration.contact_phone}
                    </dd>
                  </div>
                  {/* Hide email row completely if empty or '-' */}
                  {createdRegistration.contact_email &&
                    createdRegistration.contact_email !== '-' &&
                    createdRegistration.contact_email.trim() !== '' && (
                      <div>
                        <dt className="text-neutral-500">Email</dt>
                        <dd className="font-medium text-neutral-900 dark:text-neutral-100 mt-0.5">
                          {createdRegistration.contact_email}
                        </dd>
                      </div>
                    )}
                  <div>
                    <dt className="text-neutral-500">Waktu Mendaftar</dt>
                    <dd className="font-medium text-neutral-900 dark:text-neutral-100 mt-0.5">
                      {formatIndoDate(createdRegistration.created_at, true)}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Navigation Actions */}
              <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-neutral-200 pt-6 dark:border-neutral-800">
                <Link
                  href={`/status?code=${encodeURIComponent(formatTicketCode(createdRegistration.code))}`}
                  onClick={() => {
                    try {
                      sessionStorage.setItem('evpage_status_prefill_phone', createdRegistration.contact_phone);
                    } catch {
                      // Ignore private browsing storage restrictions
                    }
                  }}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-xs font-medium text-neutral-700 shadow-2xs hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Pantau Status di Halaman Cek Tiket</span>
                </Link>

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setCreatedRegistration(null);
                    window.location.reload();
                  }}
                  className="text-xs text-neutral-500"
                >
                  Daftarkan Peserta / Tim Lain
                </Button>
              </div>
            </div>
          </div>
        ) : (
          /* REGISTRATION FORM VIEW */
          <div className="space-y-8">
            {/* Cover Banner */}
            {event.cover_url && (
              <div className="relative h-48 sm:h-64 w-full overflow-hidden rounded-2xl bg-neutral-100 dark:bg-neutral-800 shadow-sm border border-neutral-200/80 dark:border-neutral-800">
                <EventBannerImage
                  src={event.cover_url}
                  alt={event.title}
                  priority
                />
              </div>
            )}

            {/* Event Header Information */}
            <div className="border-b border-neutral-200 pb-6 dark:border-neutral-800">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <Badge variant={isClosed || isDeadlinePassed || isQuotaFull ? 'destructive' : 'success'}>
                  {isClosed
                    ? 'Pendaftaran Ditutup'
                    : isDeadlinePassed
                      ? 'Batas Waktu Berakhir'
                      : isQuotaFull
                        ? 'Kuota Penuh'
                        : 'Pendaftaran Terbuka'}
                </Badge>
                {event.price_type === 'free' ? (
                  <Badge variant="secondary">Gratis</Badge>
                ) : (
                  <Badge variant="outline">{formatRupiah(event.price_amount)}</Badge>
                )}
              </div>

              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-neutral-900 dark:text-neutral-50">
                {event.title}
              </h1>

              {/* Event Information Cards Grid */}
              <EventInfoCards
                event={event}
                cardOrder={resolveCardOrder(event.type_config)}
                hiddenCards={((event.type_config as { hidden_cards?: unknown })?.hidden_cards as InfoCardId[]) || []}
                remainingQuota={remainingQuota}
                quotaUnit={quotaUnit}
                isQuotaFull={isQuotaFull}
                joinsWaitlist={joinsWaitlist}
              />

              {/* Description (Markdown-like formatting) */}
              {event.description && (
                <div className="mt-5 rounded-2xl border border-neutral-200/80 bg-white/95 p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-all duration-200 dark:border-neutral-800/80 dark:bg-neutral-900/80 backdrop-blur-xs text-sm text-neutral-700 dark:text-neutral-300 whitespace-pre-line break-words leading-relaxed">
                  {/* http(s) URLs written by the organizer become clickable links */}
                  {formatDescriptionText(event.description).map((seg, i) =>
                    seg.type === 'link' ? (
                      <a
                        key={i}
                        href={seg.href}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
                      >
                        {seg.value}
                      </a>
                    ) : seg.type === 'bold' ? (
                      <strong key={i} className="font-bold text-neutral-900 dark:text-neutral-100">
                        {seg.value}
                      </strong>
                    ) : (
                      <React.Fragment key={i}>{seg.value}</React.Fragment>
                    )
                  )}
                </div>
              )}
            </div>

            {/* CLOSED STATE ALERT */}
            {(isClosed || isDeadlinePassed || registrationBlocked) ? (
              <div className="rounded-xl border border-red-200 bg-red-50/80 p-6 text-center dark:border-red-900 dark:bg-red-950/40">
                <AlertTriangle className="mx-auto h-8 w-8 text-red-600 dark:text-red-400" />
                <h3 className="mt-3 text-lg font-bold text-red-900 dark:text-red-200">
                  Pendaftaran Telah Ditutup
                </h3>
                <p className="mt-1 text-xs text-red-700 dark:text-red-300 max-w-md mx-auto">
                  {isQuotaFull
                    ? 'Mohon maaf, kuota peserta untuk event ini sudah terpenuhi.'
                    : isDeadlinePassed
                      ? 'Batas waktu pendaftaran untuk event ini telah berakhir.'
                      : 'Pendaftaran event ini sedang dinonaktifkan oleh pihak penyelenggara.'}
                </p>
                <div className="mt-5">
                  <Link
                    href="/"
                    className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-xs font-semibold text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Lihat Event Lainnya</span>
                  </Link>
                </div>
              </div>
            ) : (
              /* REGISTRATION FORM */
              <form onSubmit={handleSubmit} className="space-y-8">
                {/* Anti-spam Honeypot (hidden from normal users) */}
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="website_url">Do not fill this</label>
                  <input
                    id="website_url"
                    type="text"
                    name="website_url"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                  />
                </div>

                {/* Registration Form (Unified Google Form style, no sections) */}
                <div className="rounded-xl border border-neutral-200/90 bg-white p-6 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
                  <div className="mb-6 border-b border-neutral-200 pb-3 dark:border-neutral-800">
                    <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                      Formulir Pendaftaran
                    </h2>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                      Lengkapi seluruh data pendaftaran di bawah ini dengan benar.
                    </p>
                  </div>

                  <div className="space-y-6">
                    {event.form_schema.map((field) => (
                      <DynamicFormField
                        key={field.id}
                        field={field}
                        eventId={event.id}
                        value={answers[field.id]}
                        onChange={(val) => {
                          setAnswers((prev) => ({
                            ...prev,
                            [field.id]: val,
                          }));
                          setErrors((prev) => {
                            const hasFieldErr = Boolean(prev[field.id]);
                            const prefix = `${field.id}_`;
                            const hasSubErr = Object.keys(prev).some((k) => k.startsWith(prefix));
                            if (!hasFieldErr && !hasSubErr) return prev;
                            const updated = { ...prev };
                            delete updated[field.id];
                            for (const k of Object.keys(updated)) {
                              if (k.startsWith(prefix)) delete updated[k];
                            }
                            return updated;
                          });
                        }}
                        error={errors[field.id]}
                        subFieldErrors={errors}
                      />
                    ))}
                  </div>
                </div>

                {/* Payment Section (if not free and not joining waitlist) */}
                {event.price_type !== 'free' && joinsWaitlist && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-5 dark:border-blue-900/60 dark:bg-blue-950/30">
                    <h2 className="text-sm font-bold text-blue-900 dark:text-blue-200">
                      Pembayaran Ditunda (Mode Daftar Tunggu / Waitlist)
                    </h2>
                    <p className="mt-1 text-xs text-blue-800 dark:text-blue-300 leading-relaxed">
                      Kuota utama saat ini penuh, sehingga pendaftaran Anda akan masuk ke <strong>Daftar Tunggu</strong>. Anda <strong>tidak perlu mentransfer atau mengunggah bukti pembayaran sekarang</strong>. Panitia akan menghubungi Anda apabila ada kuota yang terbuka.
                    </p>
                  </div>
                )}

                {event.price_type !== 'free' && !joinsWaitlist && (
                  <div className="rounded-xl border border-neutral-200/90 bg-white p-6 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
                    <div className="mb-4 border-b border-neutral-200 pb-3 dark:border-neutral-800">
                      <div className="flex items-center justify-between">
                        <div>
                          <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                            Rincian Biaya & Pembayaran
                          </h2>
                          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                            Silakan transfer sesuai nominal dan unggah struk bukti transfer.
                          </p>
                        </div>
                        <CreditCard className="h-5 w-5 text-neutral-400" />
                      </div>
                    </div>

                    {/* Total Cost Display Box */}
                    <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-800/40 mb-6">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div>
                          <span className="text-xs font-semibold uppercase text-neutral-500 dark:text-neutral-400 block">
                            Total Yang Harus Dibayar
                          </span>
                          <span className="text-2xl sm:text-3xl font-extrabold text-neutral-900 dark:text-neutral-100">
                            {formatRupiah(totalCost)}
                          </span>
                        </div>
                        {totalCost > 0 && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={handleCopyAmount}
                            className="h-8 text-xs gap-1.5 self-start sm:self-auto bg-white dark:bg-neutral-800 cursor-pointer"
                          >
                            {copiedAmount ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                <span>Nominal Tersalin!</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                <span>Salin Nominal</span>
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                      {event.price_type === 'per_participant' && (
                        <p className="text-[11px] text-neutral-500 mt-2">
                          Dihitung berdasarkan jumlah peserta yang didaftarkan ({formatRupiah(event.price_amount)} /peserta)
                        </p>
                      )}
                    </div>

                    {/* Payment Mode Selector: Bayar Sekarang vs Bayar Nanti */}
                    {(event.type_config as { allow_pay_later?: boolean } | undefined)?.allow_pay_later !== false && (
                      <div className="mb-6">
                        <span className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-2">
                          Waktu Pembayaran
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="radiogroup" aria-label="Pilih waktu pembayaran">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={paymentMode === 'now'}
                            onClick={() => setPaymentMode('now')}
                            className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                              paymentMode === 'now'
                                ? 'border-neutral-900 bg-neutral-900/[0.03] ring-1 ring-neutral-900 dark:border-neutral-100 dark:bg-neutral-100/[0.05] dark:ring-neutral-100'
                                : 'border-neutral-200 bg-white hover:border-neutral-300 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-700'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                                Bayar Sekarang
                              </span>
                              <span
                                className={`h-4 w-4 rounded-full border flex items-center justify-center ${
                                  paymentMode === 'now'
                                    ? 'border-neutral-900 dark:border-neutral-100'
                                    : 'border-neutral-300 dark:border-neutral-600'
                                }`}
                              >
                                {paymentMode === 'now' && (
                                  <span className="h-2 w-2 rounded-full bg-neutral-900 dark:bg-neutral-100" />
                                )}
                              </span>
                            </div>
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">
                              Transfer sekarang dan unggah bukti pembayaran langsung.
                            </p>
                          </button>

                          <button
                            type="button"
                            role="radio"
                            aria-checked={paymentMode === 'later'}
                            onClick={() => {
                              setPaymentMode('later');
                              setErrors((prev) => {
                                if (!prev.payment_proof) return prev;
                                const next = { ...prev };
                                delete next.payment_proof;
                                return next;
                              });
                            }}
                            className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                              paymentMode === 'later'
                                ? 'border-orange-600 bg-orange-50/70 ring-1 ring-orange-600 dark:border-orange-500 dark:bg-orange-950/30 dark:ring-orange-500'
                                : 'border-neutral-200 bg-white hover:border-neutral-300 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-700'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                                Bayar Nanti
                              </span>
                              <span
                                className={`h-4 w-4 rounded-full border flex items-center justify-center ${
                                  paymentMode === 'later'
                                    ? 'border-orange-600 dark:border-orange-400'
                                    : 'border-neutral-300 dark:border-neutral-600'
                                }`}
                              >
                                {paymentMode === 'later' && (
                                  <span className="h-2 w-2 rounded-full bg-orange-600 dark:bg-orange-400" />
                                )}
                              </span>
                            </div>
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">
                              Daftar dulu tanpa unggah bukti; transfer & konfirmasi menyusul.
                            </p>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Payment Instruction & Bank / QRIS */}
                    {(() => {
                      const qris = orgSettings?.payment_info?.qris_url?.trim() || '';
                      const hasQris =
                        qris.length > 0 &&
                        qris !== '-' &&
                        qris !== 'null' &&
                        qris !== 'undefined';
                      return (
                        <div
                          className={`grid gap-4 mb-6 ${
                            hasQris ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
                          }`}
                        >
                          {/* Bank Transfer Info (Full width if no QRIS) */}
                          <div className="rounded-xl border border-neutral-200 p-5 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-xs">
                            <div className="flex items-center justify-between mb-3 border-b border-neutral-100 pb-2.5 dark:border-neutral-800">
                              <div className="flex items-center gap-2 text-xs font-bold text-neutral-800 dark:text-neutral-200">
                                <CreditCard className="h-4 w-4 text-emerald-600" />
                                <span>Transfer Bank Manual</span>
                              </div>
                              <Badge variant="outline" className="text-[10px]">
                                {hasQris ? 'Pilihan 1' : 'Metode Transfer'}
                              </Badge>
                            </div>
                            <div className="space-y-2.5 text-xs">
                              <div>
                                <span className="text-neutral-500 block text-[11px]">Nama Bank Tujuan:</span>
                                <span className="font-bold text-sm text-neutral-900 dark:text-neutral-100">
                                  {orgSettings?.payment_info.bank_name || '-'}
                                </span>
                              </div>

                              <div>
                                <span className="text-neutral-500 block text-[11px]">Nomor Rekening:</span>
                                <div className="flex items-center justify-between gap-2 mt-0.5">
                                  <span className="font-mono font-extrabold text-base sm:text-lg text-neutral-900 dark:text-neutral-100 tracking-wider">
                                    {orgSettings?.payment_info.account_number || 'Belum diatur panitia'}
                                  </span>
                                  {orgSettings?.payment_info.account_number && (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={handleCopyAccNumber}
                                      className="h-7 text-xs gap-1.5 px-2.5 bg-neutral-50 dark:bg-neutral-800 cursor-pointer shrink-0"
                                    >
                                      {copiedAccNumber ? (
                                        <>
                                          <Check className="h-3 w-3 text-emerald-600" />
                                          <span>Tersalin</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="h-3 w-3" />
                                          <span>Salin Nomor</span>
                                        </>
                                      )}
                                    </Button>
                                  )}
                                </div>
                              </div>

                              <div>
                                <span className="text-neutral-500 block text-[11px]">Atas Nama Rekening:</span>
                                <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                                  {orgSettings?.payment_info.account_holder || '-'}
                                </span>
                              </div>

                              {orgSettings?.payment_info.instructions && (
                                <div className="mt-3 pt-2.5 border-t border-neutral-100 dark:border-neutral-800 text-[11px] text-neutral-500 leading-relaxed">
                                  {orgSettings.payment_info.instructions}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* QRIS Info: completely hidden if no QRIS exists */}
                          {hasQris && (
                            <div className="rounded-xl border border-neutral-200 p-5 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-xs flex flex-col items-center justify-center text-center">
                              <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-800 dark:text-neutral-200 mb-3">
                                <QrCode className="h-4 w-4 text-emerald-600" />
                                <span>Scan QRIS Instan</span>
                              </div>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={orgSettings!.payment_info.qris_url}
                                alt="QRIS Pembayaran Panitia"
                                className="h-36 w-36 rounded-xl border border-neutral-200 dark:border-neutral-700 object-contain p-1.5 bg-white shadow-2xs"
                              />
                              <span className="text-[11px] text-neutral-500 mt-2.5">
                                Mendukung GoPay, OVO, Dana, ShopeePay, BCA, dll.
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Upload Bukti Pembayaran (hidden when Pay Later is chosen) */}
                    {(event.type_config as { allow_pay_later?: boolean } | undefined)?.allow_pay_later !== false &&
                    paymentMode === 'later' ? (
                      <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-4 text-xs text-orange-900 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-200 leading-relaxed">
                        <strong className="block mb-1">Mode Bayar Nanti Aktif</strong>
                        Anda tidak perlu mengunggah bukti transfer sekarang. Status pendaftaran akan tercatat sebagai{' '}
                        <strong>Belum Bayar</strong>. Setelah mendaftar, silakan lakukan transfer ke rekening di atas dan kirim bukti pembayaran ke WhatsApp panitia agar E-Tiket dapat diaktifkan.
                      </div>
                    ) : (
                    <div className="space-y-2" id="payment_proof">
                      <label className="block text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                        Unggah Bukti Transfer / Resi <span className="text-red-500">*</span>
                      </label>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400">
                        Format JPG, PNG, atau PDF (maks. 5 MB).
                      </p>

                      <div className="mt-2 flex items-center gap-3">
                        <label className="relative inline-flex items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-700 shadow-2xs hover:bg-neutral-50 cursor-pointer dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 transition-colors">
                          <Upload className="h-4 w-4" />
                          <span>{paymentProof ? 'Ganti Bukti' : 'Pilih Berkas Bukti'}</span>
                          <input
                            type="file"
                            accept={PROOF_ACCEPT}
                            onChange={handleProofUpload}
                            className="sr-only"
                          />
                        </label>
                        {paymentProof && (
                          <span className="text-xs text-emerald-600 font-medium dark:text-emerald-400 flex items-center gap-1">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Berkas siap diunggah
                          </span>
                        )}
                      </div>

                      {errors.payment_proof && (
                        <p className="text-xs text-red-600 mt-1 animate-in fade-in slide-in-from-top-2">{errors.payment_proof}</p>
                      )}

                      {/* Preview Box */}
                      {paymentProof && (
                        <div className="mt-3 flex items-center gap-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-800/50">
                          {paymentProof.startsWith('data:image/') ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={paymentProof}
                              alt="Preview Bukti"
                              className="h-16 w-16 rounded object-cover border border-neutral-200 dark:border-neutral-700"
                            />
                          ) : (
                            <FileText className="h-12 w-12 text-neutral-500" />
                          )}
                          <div>
                            <div className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                              {paymentProofName || 'Bukti Pembayaran'}
                            </div>
                            <div className="text-[11px] text-neutral-500">
                              Pratinjau bukti bayar berhasil dimuat
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                    )}
                  </div>
                )}

                {/* Submit Action */}
                <div className="pt-2">
                  <Button
                    type="submit"
                    size="lg"
                    isLoading={isSubmitting}
                    className="w-full text-base font-semibold py-6 shadow-md"
                  >
                    Kirim Pendaftaran & Dapatkan Kode Tiket
                  </Button>
                  {isSubmitting && submitStep ? (
                    <p
                      key={submitStep}
                      role="status"
                      className="text-center text-xs font-medium text-neutral-600 dark:text-neutral-300 mt-3 animate-in fade-in slide-in-from-bottom-2"
                    >
                      {submitStep}
                    </p>
                  ) : (
                    <p className="text-center text-xs text-neutral-400 mt-3">
                      Dengan mendaftar, Anda menyetujui seluruh ketentuan & regulasi yang berlaku pada event ini.
                    </p>
                  )}
                </div>
              </form>
            )}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="mt-auto border-t border-neutral-200 bg-white py-6 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="mx-auto flex max-w-3xl flex-col items-center justify-between gap-3 px-4 text-xs text-neutral-500 dark:text-neutral-400 sm:flex-row sm:px-6">
          <div>
            &copy; 2026 {orgSettings?.name || 'EvPage'}. Sistem Pendaftaran Mandiri.
          </div>
          <div className="flex items-center gap-4">
            <Link href="/status" className="hover:underline">
              Cek Status
            </Link>
            <Link href="/" className="hover:underline">
              Semua Event
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

