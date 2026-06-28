import { ArrowRight, Bot, GitBranch, TerminalSquare } from 'lucide-react';
import { BrandMark } from '../../BrandMark';

interface Props {
  onNext: () => void;
}

const HIGHLIGHTS = [
  {
    icon: Bot,
    title: 'Agentic editing',
    body: 'Describe a change; the agent reads, plans, and edits across files.',
  },
  {
    icon: TerminalSquare,
    title: 'Real tools',
    body: 'Runs your terminal, tests, and git — not just suggestions.',
  },
  {
    icon: GitBranch,
    title: 'Your stack',
    body: 'Bring any model. Keys stay on your machine.',
  },
];

export function WelcomeStep({ onNext }: Props) {
  return (
    <div className="flex flex-col items-center justify-center flex-1 text-center px-8">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <div className="flex justify-center mb-7">
          <BrandMark size={68} />
        </div>
      </div>

      <div className="animate-rise" style={{ animationDelay: '60ms' }}>
        <h1 className="vlm-onboarding-step-title">Welcome to Vellum Code</h1>
        <p className="vlm-onboarding-step-subtitle mt-3 text-[15px] max-w-md mx-auto leading-relaxed">
          An AI engineering IDE. Let's set it up — themes, fonts, terminal, and
          your model. Takes about a minute.
        </p>
      </div>

      <div
        className="animate-rise mt-10 grid w-full max-w-[560px] grid-cols-3 gap-3"
        style={{ animationDelay: '120ms' }}
      >
        {HIGHLIGHTS.map((h) => (
          <div key={h.title} className="vlm-onboarding-card flex flex-col items-start gap-2 text-left">
            <span className="vlm-onboarding-tool-glyph">
              <h.icon className="h-4 w-4" strokeWidth={1.7} />
            </span>
            <span className="text-[12.5px] font-medium text-text-primary">{h.title}</span>
            <span className="text-[11px] text-text-tertiary leading-relaxed">{h.body}</span>
          </div>
        ))}
      </div>

      <div className="animate-rise mt-10" style={{ animationDelay: '180ms' }}>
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
