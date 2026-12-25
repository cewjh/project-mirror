// The short answer above a rule-based report: a statement, its reasons, and charts. The figures come
// in from the report's queries; the reasoning is written here as rules, and a sentence appears only
// when the figures support it. The user-facing text is Turkish. Nothing here may reach a model or an
// eval.
import type { Chart } from "../../shared/chart.ts";
import { NEXT_MONTH } from "../config.ts";
import {
  BASE_MONTH,
  BUDGET_INCREASE_PCT,
  CURRENT_MONTH,
  chainChart,
  conflictChart,
  MONTHLY_CAPACITY,
  monthName,
  number,
  OVERTIME_PCT,
  occupancy,
  percent,
  percentOf,
  type Row,
  SLA_TARGET_PCT,
} from "./rule-format.ts";

export type ShortAnswer = { lead: string; reasons: string[]; charts: Chart[] };

const AGENTS = 20; // OPS-01
const LEADS_PER_AGENT = 790; // OPS-01
const HIRING_WEEKS = 6; // OPS-03
const UNREACHED_OR_INFO_ONLY = ["ulasilamadi", "sadece_bilgi_aliyordu"];

const byMonth = (rows: Row[], month: string) => {
  const row = rows.find((each) => each.month === month);
  if (!row) throw new Error(`Missing month: ${month}`);
  return row;
};
const slaOf = (row: Row) => percentOf(row.within_4h, row.incoming);

type NovemberFigures = {
  sales: Row[];
  channels: { name: string; sales: number }[];
  marketing: Row[];
};

export function novemberSales({ sales, channels, marketing }: NovemberFigures): ShortAnswer {
  const now = byMonth(sales, CURRENT_MONTH);
  const sold = Number(now.sales);
  const open = Number(now.open_leads);
  const attributed = Number(byMonth(marketing, CURRENT_MONTH).attributed_sales);
  const higher = attributed > sold;
  const ranked = channels.toSorted((a, b) => b.sales - a.sales);
  const earlier = sales.filter(
    (row) => String(row.month) >= BASE_MONTH && String(row.month) < CURRENT_MONTH,
  );
  return {
    lead: `Kasım'da ücretli kanallarda ${number(sold)} satış oldu.${open > 0 ? ` Ay sonunda açık kalan ${number(open)} lead'den gelecek satışlar sonraki aylara yazılır.` : ""}`,
    reasons: [
      ...(higher
        ? [
            `**Hangi rakam?** Şirketin satış kaydı esas alındı. Reklam platformu ${number(attributed)} satış bildiriyor; aynı satışı birden fazla kanalda sayabilir (veri sözlüğü) ve 1 Ekim'de sayma kuralını genişletti (TEC-02).`,
          ]
        : []),
      `**Kanallar:** ${ranked.map((channel) => `${channel.name} ${number(channel.sales)}`).join(", ")}.`,
      `**Önceki aylar:** ${earlier.map((row) => `${monthName(String(row.month))} ${number(Number(row.sales))}`).join(", ")}.`,
      "**Kapsam:** Organik satışlar bu veride yok.",
    ],
    charts: higher ? [conflictChart(attributed, sold)] : [],
  };
}

type LeadsFigures = {
  marketing: Row[];
  sales: Row[];
  lost: Row[];
  operations: Row[];
  social: Row[];
  socialSales: Row[];
};

/** Null unless the figures support that the new leads were mostly lost and the team answered later. */
export function leadsVsSales(figures: LeadsFigures): ShortAnswer | null {
  const before = byMonth(figures.sales, BASE_MONTH);
  const now = byMonth(figures.sales, CURRENT_MONTH);
  const leadGrowth = Number(now.leads) - Number(before.leads);
  const growth = (rows: Row[]) =>
    rows.reduce((sum, row) => sum + Number(row.current) - Number(row.base), 0);
  const lostGrowth = growth(figures.lost);
  const unreached = growth(
    figures.lost.filter((row) => UNREACHED_OR_INFO_ONLY.includes(String(row.reason))),
  );
  const teamBefore = byMonth(figures.operations, BASE_MONTH);
  const teamNow = byMonth(figures.operations, CURRENT_MONTH);
  const sla = { before: slaOf(teamBefore), now: slaOf(teamNow) };
  const load = {
    before: occupancy(Number(teamBefore.incoming)),
    now: occupancy(Number(teamNow.incoming)),
  };
  const supported =
    leadGrowth > 0 &&
    Number(now.sales) <= Number(before.sales) &&
    unreached > leadGrowth / 2 &&
    lostGrowth > 0 &&
    unreached > lostGrowth / 2 &&
    load.now > load.before &&
    sla.now < sla.before;
  if (!supported) return null;

  const socialBefore = byMonth(figures.socialSales, BASE_MONTH);
  const socialNow = byMonth(figures.socialSales, CURRENT_MONTH);
  const socialGrowth = Number(socialNow.leads) - Number(socialBefore.leads);
  const formBefore = Number(byMonth(figures.social, BASE_MONTH).form_leads);
  const formLeads = Number(byMonth(figures.social, CURRENT_MONTH).form_leads);
  const marketingLeads = Number(byMonth(figures.marketing, CURRENT_MONTH).leads);
  const source = [
    socialGrowth > leadGrowth / 2 &&
      socialGrowth <= leadGrowth &&
      `Lead artışının ${percent(percentOf(socialGrowth, leadGrowth), 0)} kadarı sosyal medyadan geldi; aynı dönemde sosyal medya satışı ${number(Number(socialBefore.sales))} → ${number(Number(socialNow.sales))}.`,
    formBefore === 0 &&
      formLeads > 0 &&
      `Kasım lead'lerinin ${percent(percentOf(formLeads, marketingLeads), 0)} kadarı, Eylül'de yayında olmayan Hızlı Form'dan geldi.`,
  ].filter(Boolean);
  const open = Number(now.open_leads);

  return {
    lead: "Yeni lead'lerin çoğu ulaşılamayan veya yalnızca bilgi isteyen kişiler oldu, yoğunlaşan ekip de daha geç yanıt verdi. Veri buna işaret ediyor ama kesin nedeni kanıtlamıyor.",
    reasons: [
      `**Rakamlar:** Eylül'den Kasım'a lead ${number(Number(before.leads))} → ${number(Number(now.leads))} (+${percent(percentOf(leadGrowth, before.leads), 0)}), satış ${number(Number(before.sales))} → ${number(Number(now.sales))}.`,
      `**Kayıplar:** Ulaşılamayan ve yalnızca bilgi isteyenler ${number(unreached)} kişi arttı.${unreached <= lostGrowth ? ` Bu, kayıp artışının ${percent(percentOf(unreached, lostGrowth), 0)} kadarı (${number(unreached)} / ${number(lostGrowth)}).` : ""}`,
      ...(source.length > 0 ? [`**Kaynak:** ${source.join(" ")}`] : []),
      `**Yanıt hızı:** Ekip doluluğu ${percent(load.before, 0)} → ${percent(load.now, 0)}, 4 saat içinde yanıt ${percent(sla.before)} → ${percent(sla.now)}. İyi lead'ler de geç aranıp kaybedilmiş olabilir.`,
      ...(open > 0
        ? [
            `**Açık kalanlar:** ${number(open)} lead'in sonucu belli değil; satışa dönenler sonraki aylara yazılır.`,
          ]
        : []),
    ],
    charts: [
      chainChart({
        leadsBefore: Number(before.leads),
        leadsNow: Number(now.leads),
        marketingLeads,
        formLeads,
        incoming: Number(teamNow.incoming),
        slaBefore: sla.before,
        sla: sla.now,
      }),
    ],
  };
}

/** `decemberLeads` and `raisedLeads` are the report's two scenarios, on November's spend. */
export function decemberCapacity(
  operations: Row[],
  decemberLeads: number,
  raisedLeads: number,
): ShortAnswer {
  const overtime = (MONTHLY_CAPACITY * (100 + OVERTIME_PCT)) / 100;
  const months = operations.map((row) => ({
    name: monthName(String(row.month)),
    leads: Number(row.incoming),
    sla: slaOf(row),
  }));
  const fewestFirst = months.toSorted((a, b) => a.leads - b.leads);
  const met = fewestFirst.filter((month) => month.sla >= SLA_TARGET_PCT);
  const best = met.at(-1);
  const worst = fewestFirst.find((month) => month.sla < SLA_TARGET_PCT);
  // Only when the leads alone separate the months that met the target from those that missed it.
  const breaks =
    best && worst && best.leads < worst.leads && worst.leads < MONTHLY_CAPACITY
      ? { best, worst }
      : undefined;
  const beyond =
    raisedLeads > overtime
      ? "; bu, fazla mesaiyle de karşılanamaz"
      : raisedLeads > MONTHLY_CAPACITY
        ? "; bu, ancak fazla mesaiyle karşılanabilir"
        : "";

  return {
    lead: `Ekip Aralık'ta en fazla ${number(MONTHLY_CAPACITY)} lead işleyebilir, fazla mesaiyle ${number(overtime)}.${breaks ? " Ancak 4 saat içinde yanıt hedefi bu sınıra gelmeden bozuluyor." : ""}`,
    reasons: [
      `**Kapasite:** ${AGENTS} temsilci × ${LEADS_PER_AGENT} lead = ${number(MONTHLY_CAPACITY)} (OPS-01). Geçici fazla mesai en fazla %${OVERTIME_PCT} ekler: ${number(MONTHLY_CAPACITY)} × ${number(1 + OVERTIME_PCT / 100, 2)} = ${number(overtime)}; maliyeti hesaplanmadı (OPS-03).`,
      ...(breaks
        ? [
            `**Yanıt hızı:** Hedef en az %${SLA_TARGET_PCT} (OPS-02). Ayda ${number(breaks.best.leads)} lead'e kadar tuttu; ${number(breaks.worst.leads)} lead gelen ayda oran ${percent(breaks.worst.sla)} oldu. Arada tam nerede bozulduğunu veri göstermiyor.`,
          ]
        : []),
      `**Aralık:** Harcama ve lead maliyeti Kasım'daki gibi kalırsa yaklaşık ${number(decemberLeads)} lead gelir, kapasitenin ${percent(occupancy(decemberLeads), 0)} kadarı. Harcama %${BUDGET_INCREASE_PCT} artarsa yaklaşık ${number(raisedLeads)} lead gelir${beyond}.`,
      `**Yeni kadro:** Onaylı kadro yok; onay çıksa da işe alım ve eğitim en az ${HIRING_WEEKS} hafta sürer (OPS-03).`,
    ],
    charts: [
      {
        type: "bar",
        title: `4 saat içinde yanıt oranı (hedef en az %${SLA_TARGET_PCT})`,
        unit: "%",
        bars: months.map((month) => ({
          label: `${month.name} (${number(month.leads)} lead)`,
          value: Math.round(month.sla * 10) / 10,
        })),
      },
    ],
  };
}

type CashFigures = {
  /** End-of-month cash with the current and with the raised budget. */
  current: number;
  raised: number;
  reserve: number;
  collections: number;
  /** The budget the increase adds. */
  extra: number;
};

export function cashReserve(figures: CashFigures): ShortAnswer {
  const { current, raised, reserve, collections, extra } = figures;
  const millions = (value: number) => `${number(value / 1e6, 2)} milyon TL`;
  const limit = `sınır ${millions(reserve)}`;
  const lead =
    current < reserve
      ? `Evet, mevcut bütçeyle bile Aralık sonunda ${millions(current)} kalır; ${limit}.`
      : `Hayır, mevcut bütçeyle Aralık sonunda ${millions(current)} kalır; ${limit}. ${
          raised < reserve
            ? `Bütçe %${BUDGET_INCREASE_PCT} artarsa ${millions(raised)}'ye iner ve sınırın altında kalır.`
            : `Bütçe %${BUDGET_INCREASE_PCT} artsa da ${millions(raised)} ile sınırın üstünde kalır.`
        }`;
  const margin = current - reserve;
  const shortfall = percentOf(margin, collections);
  const chart = (label: string, value: number): Chart => ({
    type: "threshold",
    title: `${monthName(NEXT_MONTH)} sonu nakit, ${label}`,
    unit: "TL",
    label: "Ay sonu nakit",
    value,
    limit: reserve,
    met: value >= reserve,
  });

  return {
    lead,
    reasons: [
      ...(margin > 0 && shortfall < 10
        ? [
            `**Pay dar:** Sınırın üstünde ${number(margin)} TL kalıyor. Tahsilat ${number(collections)} TL'lik tahminden yaklaşık ${percent(shortfall)} daha düşük gelirse bu pay biter (${number(margin)} / ${number(collections)}).`,
          ]
        : []),
      `**%${BUDGET_INCREASE_PCT} artış:** ${number(current)} − ${number(extra)} = ${number(raised)} TL. Ek satıştan gelebilecek tahsilat sayılmadı (FIN-A2).`,
      "**Tahmin:** Tahsilat bir tahmindir; gerçekleşen tutar sonucu değiştirir.",
    ],
    charts: [chart("mevcut bütçe", current), chart(`%${BUDGET_INCREASE_PCT} artış`, raised)],
  };
}
