import { MfaStepUpProvider } from "@/components/products/MfaStepUp";
import PricingDraftPanel from "@/components/products/PricingDraftPanel";

export default function KarryamPage() {
  return (
    <MfaStepUpProvider>
      <PricingDraftPanel />
    </MfaStepUpProvider>
  );
}
