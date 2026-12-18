import AskPanel from '@/components/AskPanel';
import { Band } from '@/components/ui';
import { networkName } from '@/lib/network';

export const metadata = { title: 'Ask · Snapfall' };

/**
 * "Ask Snapfall": a read-only business view built with OpenUI. A question picks which screen to
 * show; the dashboard's own chain readers compute every figure on it. Testnet only.
 */
export default function AskPage() {
  const testnet = networkName() === 'arc-testnet';
  return (
    <>
      <Band
        title="Ask"
        lede="Ask about a testnet job or the capital pool. The answer is a screen, not a paragraph."
        sub="Code reads every figure from the Arc testnet contracts. A model, when one is configured, only picks and orders the components. Nothing here can move money, sign or approve."
      />
      <div className="wrap content">
        {testnet ? (
          <AskPanel />
        ) : (
          <p className="empty">Ask is testnet-only. This build reads Arc mainnet, so the view is off.</p>
        )}
      </div>
    </>
  );
}
