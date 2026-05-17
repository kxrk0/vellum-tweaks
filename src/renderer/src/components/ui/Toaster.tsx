import { Toaster as SonnerToaster } from 'sonner';
import { CheckCircle2, XCircle, Info, AlertTriangle, Loader2 } from 'lucide-react';

/**
 * Aurora-themed toast renderer. Sonner is wrapped here so every toast in the
 * app gets the same dark surface, gradient action button, magenta hairline,
 * and consistent stagger spacing — without each call site repeating styling.
 */
export function Toaster() {
  return (
    <SonnerToaster
      theme="dark"
      position="bottom-right"
      visibleToasts={4}
      gap={10}
      offset={20}
      duration={3800}
      closeButton
      expand
      richColors={false}
      className="vlm-toaster"
      icons={{
        success: <CheckCircle2 className="h-4 w-4" />,
        error: <XCircle className="h-4 w-4" />,
        info: <Info className="h-4 w-4" />,
        warning: <AlertTriangle className="h-4 w-4" />,
        loading: <Loader2 className="h-4 w-4 animate-spin" />
      }}
      toastOptions={{
        classNames: {
          toast: 'vlm-toast',
          title: 'vlm-toast-title',
          description: 'vlm-toast-desc',
          actionButton: 'vlm-toast-action',
          cancelButton: 'vlm-toast-cancel',
          closeButton: 'vlm-toast-close',
          success: 'vlm-toast-success',
          error: 'vlm-toast-error',
          warning: 'vlm-toast-warning',
          info: 'vlm-toast-info',
          loading: 'vlm-toast-loading'
        }
      }}
    />
  );
}
