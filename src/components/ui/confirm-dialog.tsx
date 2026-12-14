'use client';

import React from 'react';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AlertTriangle, CheckCircle2, Info, RotateCcw } from 'lucide-react';

export type ConfirmDialogVariant = 'default' | 'destructive' | 'warning' | 'success';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmDialogVariant;
  isLoading?: boolean;
  onConfirm: () => void | Promise<void>;
  /** Optional text input (e.g. for rejection reason or unpaid note) */
  inputLabel?: string;
  inputPlaceholder?: string;
  inputValue?: string;
  onInputChange?: (value: string) => void;
  inputRequired?: boolean;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Ya, Lanjutkan',
  cancelLabel = 'Batal',
  variant = 'default',
  isLoading = false,
  onConfirm,
  inputLabel,
  inputPlaceholder,
  inputValue = '',
  onInputChange,
  inputRequired = false,
}: ConfirmDialogProps) {
  const iconAndColor =
    variant === 'destructive'
      ? {
          icon: <AlertTriangle className="h-5 w-5 shrink-0" />,
          headerClass: 'text-red-600 dark:text-red-400',
          btnVariant: 'destructive' as const,
          btnClass: '',
        }
      : variant === 'warning'
      ? {
          icon: <RotateCcw className="h-5 w-5 shrink-0" />,
          headerClass: 'text-amber-600 dark:text-amber-400',
          btnVariant: 'default' as const,
          btnClass:
            'bg-amber-600 text-white hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500',
        }
      : variant === 'success'
      ? {
          icon: <CheckCircle2 className="h-5 w-5 shrink-0" />,
          headerClass: 'text-emerald-600 dark:text-emerald-400',
          btnVariant: 'default' as const,
          btnClass:
            'bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500',
        }
      : {
          icon: <Info className="h-5 w-5 shrink-0" />,
          headerClass: 'text-neutral-900 dark:text-neutral-100',
          btnVariant: 'default' as const,
          btnClass: '',
        };

  const confirmDisabled = isLoading || (Boolean(inputLabel) && inputRequired && !inputValue.trim());

  const handleConfirm = async () => {
    if (confirmDisabled) return;
    await onConfirm();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isLoading && onOpenChange(next)} ariaLabel={title}>
      <div className="space-y-4">
        <div className={`flex items-center gap-2 font-bold text-sm sm:text-base pr-6 ${iconAndColor.headerClass}`}>
          {iconAndColor.icon}
          <span>{title}</span>
        </div>

        <div className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
          {description}
        </div>

        {inputLabel && onInputChange && (
          <div>
            <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 block mb-1">
              {inputLabel}
              {inputRequired && <span className="text-red-500 ml-0.5">*</span>}
            </label>
            <Input
              type="text"
              value={inputValue}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder={inputPlaceholder}
              className="text-xs"
              disabled={isLoading}
            />
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            className="text-xs"
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={iconAndColor.btnVariant}
            size="sm"
            onClick={handleConfirm}
            isLoading={isLoading}
            disabled={confirmDisabled}
            className={`text-xs font-semibold ${iconAndColor.btnClass}`}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
