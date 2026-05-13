import { ArrowRight } from 'lucide-react';
import { BrandMark } from '../../BrandMark';

interface Props {
  onNext: () => void;
}

export function WelcomeStep({ onNext }: Props) {
  return (
    <div className="flex flex-col items-center justify-center flex-1 text-center px-8">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <div className="flex justify-center mb-8">
          <BrandMark size={72} />
        </div>
      </div>

      <div className="animate-rise" style={{ animationDelay: '60ms' }}>
        <h1 className="vlm-onboarding-step-title">
          Vellum Code
        </h1>
        <p className="vlm-onboarding-step-subtitle mt-4 text-[16px] max-w-md mx-auto leading-relaxed">
          An AI engineering IDE.
        </p>
      </div>

      <div className="animate-rise mt-14" style={{ animationDelay: '120ms' }}>
        <button
          type="button"
          onClick={onNext}
          className="vlm-cta h-[44px] px-7 text-[14px] font-medium gap-2.5"
        >
          Get Started
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
