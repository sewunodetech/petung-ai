import { BottomNav } from "@/components/BottomNav";
import { OnboardingGate } from "@/components/OnboardingGate";
import { CloseScheduler } from "@/components/CloseScheduler";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="app-frame">
        <main className="shell">{children}</main>
        <BottomNav />
      </div>
      <CloseScheduler />
      <OnboardingGate />
    </>
  );
}
