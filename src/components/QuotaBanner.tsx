import { AlertCircle } from 'lucide-react';

interface QuotaBannerProps {
  visible: boolean;
  onDismiss: () => void;
}

export function QuotaBanner({ visible, onDismiss }: QuotaBannerProps) {
  if (!visible) return null;

  return (
    <div
      role="alert"
      className="sticky top-0 z-50 w-full bg-amber-50 border-b border-amber-300 px-4 py-2.5 text-amber-950"
    >
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
          <p className="font-medium">
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account. Local Cauvery Delta GIS search remains available.
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-700 cursor-pointer"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
