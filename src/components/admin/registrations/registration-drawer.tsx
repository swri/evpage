'use client';

import React from 'react';
import { Registration, RegistrationStatus } from '@/types';
import { Sheet } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PaymentProofPreview } from '@/components/admin/payment-proof-preview';
import { formatIndoDate, formatRupiah, formatTicketCode } from '@/lib/utils';
import { DEFAULT_UNPAID_NOTE, isDefaultUnpaidNote, isRegistrationUnpaid } from '@/lib/registration-status';
import { Save, MessageSquare, ExternalLink, Edit, FileText } from 'lucide-react';

interface RegistrationDrawerProps {
  activeDetailReg: Registration | null;
  onClose: () => void;
  canVerify: boolean;
  canEdit: boolean;
  drawerStatus: RegistrationStatus;
  setDrawerStatus: (status: RegistrationStatus) => void;
  drawerNote: string;
  setDrawerNote: (note: string) => void;
  saveDrawerStatus: () => void;
  editMode: boolean;
  setEditMode: (edit: boolean) => void;
  editFormData: {
    contact_name: string;
    contact_phone: string;
    contact_email: string;
  };
  setEditFormData: React.Dispatch<
    React.SetStateAction<{
      contact_name: string;
      contact_phone: string;
      contact_email: string;
    }>
  >;
  saveContactEdit: () => void;
  generateRegistrantWALink: (reg: Registration) => string;
}

export function RegistrationDrawer({
  activeDetailReg,
  onClose,
  canVerify,
  canEdit,
  drawerStatus,
  setDrawerStatus,
  drawerNote,
  setDrawerNote,
  saveDrawerStatus,
  editMode,
  setEditMode,
  editFormData,
  setEditFormData,
  saveContactEdit,
  generateRegistrantWALink,
}: RegistrationDrawerProps) {
  return (
    <Sheet open={!!activeDetailReg} onOpenChange={(open) => !open && onClose()}>
      {activeDetailReg && (
        <div className="space-y-6">
          <div>
            <div className="text-xs uppercase font-bold text-neutral-400">
              Detail Registrasi Peserta
            </div>
            <div className="flex items-center justify-between mt-1">
              <h2 className="text-xl font-bold font-mono text-neutral-900 dark:text-neutral-100">
                {formatTicketCode(activeDetailReg.code)}
              </h2>
              {activeDetailReg.status === 'pending' && isRegistrationUnpaid(activeDetailReg) ? (
                <Badge
                  variant="outline"
                  className="border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-300"
                >
                  Belum Bayar
                </Badge>
              ) : (
                <Badge
                  variant={
                    activeDetailReg.status === 'verified'
                      ? 'success'
                      : activeDetailReg.status === 'pending'
                      ? 'warning'
                      : activeDetailReg.status === 'waitlisted'
                      ? 'info'
                      : 'destructive'
                  }
                >
                  {activeDetailReg.status === 'verified'
                    ? 'Terverifikasi'
                    : activeDetailReg.status === 'pending'
                    ? 'Menunggu'
                    : activeDetailReg.status === 'waitlisted'
                    ? 'Daftar Tunggu'
                    : 'Ditolak'}
                </Badge>
              )}
            </div>
            <p className="text-xs text-neutral-500 mt-1">
              Didaftarkan pada: {formatIndoDate(activeDetailReg.created_at, true)}
            </p>
          </div>

          {/* Status Controller Box (hidden for roles without registrations.verify) */}
          <div
            className={`rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-800/50 space-y-3 ${
              canVerify ? '' : 'hidden'
            }`}
          >
            <div className="text-xs font-semibold text-neutral-800 dark:text-neutral-200 uppercase">
              Perbarui Status & Catatan
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { key: 'verified', label: 'Verifikasi', status: 'verified' as RegistrationStatus },
                  { key: 'pending', label: 'Menunggu', status: 'pending' as RegistrationStatus },
                  ...(activeDetailReg.total_amount > 0
                    ? [{ key: 'unpaid', label: 'Belum Bayar', status: 'pending' as RegistrationStatus }]
                    : []),
                  { key: 'rejected', label: 'Tolak', status: 'rejected' as RegistrationStatus },
                ] as const
              ).map((item) => {
                const isUnpaidSelected =
                  drawerStatus === 'pending' &&
                  activeDetailReg.total_amount > 0 &&
                  isDefaultUnpaidNote(drawerNote);
                const active =
                  item.key === 'unpaid'
                    ? isUnpaidSelected
                    : item.key === 'pending'
                    ? drawerStatus === 'pending' && !isUnpaidSelected
                    : drawerStatus === item.status;

                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setDrawerStatus(item.status);
                      if (item.key === 'unpaid') {
                        if (!isDefaultUnpaidNote(drawerNote)) {
                          setDrawerNote(DEFAULT_UNPAID_NOTE);
                        }
                      } else if (item.key === 'pending' && isDefaultUnpaidNote(drawerNote)) {
                        setDrawerNote('');
                      }
                    }}
                    className={`rounded-lg py-1.5 px-2 text-xs font-semibold transition-colors cursor-pointer border ${
                      active
                        ? item.key === 'verified'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : item.key === 'unpaid'
                          ? 'bg-orange-600 text-white border-orange-600'
                          : item.key === 'pending'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-red-600 text-white border-red-600'
                        : 'bg-white text-neutral-700 border-neutral-300 dark:bg-neutral-900 dark:text-neutral-300 dark:border-neutral-700'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div>
              <label className="text-[11px] text-neutral-500 block mb-1">
                Catatan Admin (terlihat oleh pendaftar di halaman cek status):
              </label>
              <Input
                type="text"
                placeholder="Contoh: Bukti transfer BCA valid Rp 750.000 / Bukti tidak jelas..."
                value={drawerNote}
                onChange={(e) => setDrawerNote(e.target.value)}
                className="text-xs h-8"
              />
            </div>

            <Button
              size="sm"
              onClick={saveDrawerStatus}
              className="w-full text-xs font-semibold h-8"
            >
              <Save className="h-3.5 w-3.5 mr-1" />
              Simpan Perubahan Status
            </Button>
          </div>

          {/* Direct WhatsApp Contact Button */}
          <div>
            <a
              href={generateRegistrantWALink(activeDetailReg)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
            >
              <MessageSquare className="h-4 w-4" />
              <span>Hubungi {activeDetailReg.contact_name} via WhatsApp</span>
              <ExternalLink className="h-3.5 w-3.5 opacity-80" />
            </a>
          </div>

          {/* Payment Proof Section */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-2">
              Bukti Pembayaran (Total: {formatRupiah(activeDetailReg.total_amount)})
            </h3>
            {activeDetailReg.payment_proof_path ? (
              <PaymentProofPreview path={activeDetailReg.payment_proof_path} />
            ) : (
              <div className="rounded-lg border border-dashed border-neutral-300 p-4 text-center text-xs text-neutral-400">
                Tidak ada bukti pembayaran yang diunggah (Event Gratis / Belum diupload)
              </div>
            )}
          </div>

          {/* Contact Information & Edit Mode */}
          <div className="border-t border-neutral-200 pt-4 dark:border-neutral-800">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Data Kontak Penanggung Jawab
              </h3>
              <button
                type="button"
                onClick={() => setEditMode(!editMode)}
                disabled={!canEdit}
                className="text-xs text-neutral-600 dark:text-neutral-300 hover:underline flex items-center gap-1 disabled:opacity-40 disabled:no-underline"
              >
                <Edit className="h-3 w-3" />
                <span>{editMode ? 'Batal Edit' : 'Edit Kontak'}</span>
              </button>
            </div>

            {editMode ? (
              <div className="space-y-3 bg-neutral-50 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 dark:bg-neutral-800/40">
                <div>
                  <label className="text-[11px] text-neutral-500">Nama Kontak</label>
                  <Input
                    type="text"
                    value={editFormData.contact_name}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, contact_name: e.target.value })
                    }
                    className="text-xs h-8 mt-1"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-500">Nomor WhatsApp</label>
                  <Input
                    type="tel"
                    value={editFormData.contact_phone}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, contact_phone: e.target.value })
                    }
                    className="text-xs h-8 mt-1"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-500">Email</label>
                  <Input
                    type="email"
                    value={editFormData.contact_email}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, contact_email: e.target.value })
                    }
                    className="text-xs h-8 mt-1"
                  />
                </div>
                <Button size="sm" onClick={saveContactEdit} className="w-full text-xs h-8">
                  Simpan Perubahan Kontak
                </Button>
              </div>
            ) : (
              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-neutral-400">Nama Kontak</dt>
                  <dd className="font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">
                    {activeDetailReg.contact_name}
                  </dd>
                </div>
                <div>
                  <dt className="text-neutral-400">Nomor WhatsApp</dt>
                  <dd className="font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">
                    {activeDetailReg.contact_phone}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-neutral-400">Email</dt>
                  <dd className="font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">
                    {activeDetailReg.contact_email}
                  </dd>
                </div>
              </dl>
            )}
          </div>

          {/* Custom Form Answers Breakdown */}
          <div className="border-t border-neutral-200 pt-4 dark:border-neutral-800 space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              Seluruh Jawaban Formulir
            </h3>

            {activeDetailReg.schema_snapshot?.map((field) => {
              const answer = activeDetailReg.answers[field.id];

              if (field.type === 'repeater' && Array.isArray(answer)) {
                return (
                  <div
                    key={field.id}
                    className="rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 dark:border-neutral-800 dark:bg-neutral-800/30"
                  >
                    <div className="font-semibold text-xs text-neutral-800 dark:text-neutral-200 mb-2">
                      {field.label} ({answer.length} baris):
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-[11px] text-left">
                        <thead className="border-b border-neutral-200 dark:border-neutral-700 text-neutral-400">
                          <tr>
                            <th className="py-1 px-2">#</th>
                            {field.subFields?.map((sf) => (
                              <th key={sf.id} className="py-1 px-2">
                                {sf.label}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200 dark:divide-neutral-700">
                          {answer.map((row: Record<string, unknown>, rIdx: number) => (
                            <tr key={rIdx}>
                              <td className="py-1.5 px-2 text-neutral-400">{rIdx + 1}</td>
                              {field.subFields?.map((sf) => (
                                <td key={sf.id} className="py-1.5 px-2 font-medium">
                                  {String(row[sf.id] ?? '-')}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              }

              if (field.type === 'file') {
                return (
                  <div key={field.id} className="text-xs">
                    <span className="text-neutral-400">{field.label}:</span>
                    <RenderFileAnswer answer={answer} />
                  </div>
                );
              }

              return (
                <div key={field.id} className="text-xs">
                  <span className="text-neutral-400">{field.label}:</span>
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">
                    {Array.isArray(answer)
                      ? answer.join(', ')
                      : typeof answer === 'object' && answer !== null
                      ? (answer as { name?: string }).name || JSON.stringify(answer)
                      : (answer as string | number | undefined) || '-'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Sheet>
  );
}

function RenderFileAnswer({ answer }: { answer: unknown }) {
  if (!answer) return <div className="mt-0.5 text-neutral-400 font-semibold">-</div>;

  let url: string | null = null;
  let name = 'Berkas Terunggah';
  let isImage = false;

  if (typeof answer === 'object' && answer !== null) {
    const fileObj = answer as { name?: string; url?: string; type?: string };
    url = fileObj.url || null;
    name = fileObj.name || 'Berkas Terunggah';
    isImage = !!(
      fileObj.type?.startsWith('image/') ||
      (url && (url.startsWith('data:image') || /\.(jpg|jpeg|png|webp)($|\?)/i.test(url)))
    );
  } else if (typeof answer === 'string' && answer.trim()) {
    const str = answer.trim();
    if (str.startsWith('data:image') || /\.(jpg|jpeg|png|webp)($|\?)/i.test(str)) {
      isImage = true;
      url = str;
      name = 'Foto / Gambar (Format Lama)';
    } else if (str.startsWith('data:application/pdf')) {
      url = str;
      name = 'Dokumen PDF (Format Lama)';
    } else if (str.startsWith('http://') || str.startsWith('https://')) {
      url = str;
      name = 'Tautan Berkas';
      isImage = /\.(jpg|jpeg|png|webp)($|\?)/i.test(str);
    } else {
      return <div className="mt-0.5 text-neutral-600 dark:text-neutral-300 font-mono text-[11px] truncate">{str}</div>;
    }
  }

  if (!url) return <div className="mt-0.5 text-neutral-400 font-semibold">-</div>;

  return (
    <div className="mt-1 flex items-center gap-3 rounded-lg border border-neutral-200 bg-neutral-50 p-2.5 dark:border-neutral-800 dark:bg-neutral-800/40">
      {isImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={name}
          className="h-12 w-12 rounded object-cover border border-neutral-200 dark:border-neutral-700 shrink-0"
        />
      ) : (
        <FileText className="h-7 w-7 text-neutral-400 shrink-0" />
      )}
      <div className="overflow-hidden flex-1 min-w-0">
        <div className="text-xs font-semibold text-neutral-800 dark:text-neutral-200 truncate">
          {name}
        </div>
        <div className="text-[11px] text-neutral-500">
          {isImage ? 'Gambar / Foto' : 'Berkas Dokumen'}
        </div>
      </div>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        download={url.startsWith('data:') ? name : undefined}
        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 underline shrink-0 px-2 py-1 rounded hover:bg-blue-50 dark:hover:bg-blue-950/40"
      >
        <span>Buka / Unduh</span>
      </a>
    </div>
  );
}
