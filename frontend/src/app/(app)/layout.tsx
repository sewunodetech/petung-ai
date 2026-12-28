import { BottomNav } from "@/components/BottomNav";
import { OnboardingGate } from "@/components/OnboardingGate";
import { CloseScheduler } from "@/components/CloseScheduler";
import { SileroPreloader } from "@/components/SileroPreloader";
import { AccessGate, AccessNotice } from "@/components/AccessGate";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AccessGate>
      <div className="app-frame">
        <main className="shell"><AccessNotice />{children}</main>
        <BottomNav />
      </div>
      <CloseScheduler />
      <OnboardingGate />
      <SileroPreloader />
    </AccessGate>
  );
}
