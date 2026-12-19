import { ExternalLinkIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { Widget, WidgetHeader } from "@/kit/widgets/widget";
import { accountUrl, contractUrl, deployment, short } from "@/lib/deployment";
import { useApp } from "@/lib/store";

const REFUSALS: [string, string][] = [
  ["BadAmount", "zero or negative amount"],
  ["UnknownToken", "a token the pool does not hold"],
  ["NoLiquidity", "a swap before the first deposit"],
  ["Slippage", "output below the trader's minimum"],
  ["NoOraclePrice / StaleOraclePrice", "Reflector has no fresh price"],
  ["NoSuchTrade / AlreadySettled / TooEarly", "a settle that does not apply"],
  ["NotEnoughShares", "withdrawing shares you do not own"],
];

export function Pool() {
  const { config, latest } = useApp();
  const link = (id: string, account = false) => (
    <a className="num inline-flex items-center gap-1 hover:underline" href={account ? accountUrl(id) : contractUrl(id)} target="_blank" rel="noreferrer">{short(id, 6)} <ExternalLinkIcon className="size-3.5" /></a>
  );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Pool" description="The deployed contract, what it reads and how it is set up. There is no admin and no upgrade entry point: none of this can change." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Widget>
          <WidgetHeader title="Contracts" />
          <Table>
            <TableBody>
              <TableRow><TableCell className="text-muted-foreground">Pool</TableCell><TableCell>{link(deployment.pool)}</TableCell></TableRow>
              <TableRow><TableCell className="text-muted-foreground">Oracle</TableCell><TableCell className="flex flex-wrap items-center gap-2">{link(deployment.oracle.contract)}<span className="text-xs text-muted-foreground">Reflector, XLM/USD, 5-minute updates</span></TableCell></TableRow>
              <TableRow><TableCell className="text-muted-foreground">XLM</TableCell><TableCell>{link(deployment.tokenA.contract)}</TableCell></TableRow>
              <TableRow><TableCell className="text-muted-foreground">PUSD (test dollar)</TableCell><TableCell>{link(deployment.tokenB.contract)}</TableCell></TableRow>
              <TableRow><TableCell className="text-muted-foreground">Deployed at ledger</TableCell><TableCell className="num">{deployment.deployedLedger.toLocaleString("en-US")}{latest ? `, now ${latest.toLocaleString("en-US")}` : ""}</TableCell></TableRow>
              <TableRow><TableCell className="text-muted-foreground">Wasm</TableCell><TableCell className="num">{deployment.wasmBytes.toLocaleString("en-US")} bytes, sha256 {short(deployment.wasmSha256, 8)}</TableCell></TableRow>
            </TableBody>
          </Table>
        </Widget>
        <Widget>
          <WidgetHeader title="Settings, fixed at deploy" />
          <Table>
            <TableBody>
              <TableRow><TableCell className="text-muted-foreground">Settle delay</TableCell><TableCell className="num">{config ? `${config.settle_ledgers} ledgers, about ${Math.round((config.settle_ledgers * 5) / 60)} minutes` : "reading"}</TableCell></TableRow>
              <TableRow><TableCell className="text-muted-foreground">Oldest price accepted</TableCell><TableCell className="num">{config ? `${config.max_price_age} seconds` : "reading"}</TableCell></TableRow>
              <TableRow><TableCell className="text-muted-foreground">Volatility window</TableCell><TableCell className="num">{config ? `${config.vol_window} ledgers` : "reading"}</TableCell></TableRow>
              <TableRow><TableCell className="text-muted-foreground">Fee range</TableCell><TableCell className="num">30 to 1,000 bps</TableCell></TableRow>
              <TableRow><TableCell className="text-muted-foreground">Liquidity provider</TableCell><TableCell>{link(deployment.lp, true)}</TableCell></TableRow>
            </TableBody>
          </Table>
        </Widget>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Widget>
          <WidgetHeader title="Our agents on this pool" />
          <Table>
            <TableBody>
              {Object.entries(deployment.agents).map(([name, a]) => (
                <TableRow key={a}><TableCell className="text-muted-foreground">{name}</TableCell><TableCell>{link(a, true)}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="px-5 text-xs text-muted-foreground">Three noise traders trade at random. The arbitrage agent trades the pool back toward Reflector's price when the quoted fee still leaves a profit. The keeper settles matured trades; anyone can. The AI trader is a language model that reads the pool's quotes and decides for itself; see the AI trader page.</p>
        </Widget>
        <Widget>
          <WidgetHeader title="What the contract refuses" />
          <Table>
            <TableBody>
              {REFUSALS.map(([e, w]) => <TableRow key={e}><TableCell className="num">{e}</TableCell><TableCell className="text-muted-foreground">{w}</TableCell></TableRow>)}
            </TableBody>
          </Table>
        </Widget>
      </div>
    </div>
  );
}
