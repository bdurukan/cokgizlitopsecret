// SPDX-License-Identifier: Apache-2.0
/**
 * The statement lines served from XBRL company facts, each with the us-gaap concepts that carry it, in
 * order of preference (the first a company reports is used), and whether it is a flow over a period
 * (`duration`) or a balance at a date (`instant`).
 */

export type StatementName = "income_statement" | "balance_sheet" | "cash_flow";

export type LineSpec = {
  line: string;
  concepts: readonly string[];
  /** USD, USD/shares or shares. */
  unit: "USD" | "USD/shares" | "shares";
  kind: "duration" | "instant";
};

const usd = (line: string, ...concepts: string[]): LineSpec => ({
  line,
  concepts,
  unit: "USD",
  kind: "duration",
});
const bal = (line: string, ...concepts: string[]): LineSpec => ({
  line,
  concepts,
  unit: "USD",
  kind: "instant",
});

export const STATEMENT_LINES: { readonly [S in StatementName]: readonly LineSpec[] } = {
  income_statement: [
    usd(
      "Revenue",
      "Revenues",
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      "RevenueFromContractWithCustomerIncludingAssessedTax",
      "SalesRevenueNet",
      "SalesRevenueGoodsNet",
      "SalesRevenueServicesNet",
      "RevenuesNetOfInterestExpense",
    ),
    usd(
      "Cost of Revenue",
      "CostOfRevenue",
      "CostOfGoodsAndServicesSold",
      "CostOfGoodsSold",
      "CostOfServices",
    ),
    usd("Gross Profit", "GrossProfit"),
    usd("Research and Development Expense", "ResearchAndDevelopmentExpense"),
    usd("Selling, General and Administrative Expense", "SellingGeneralAndAdministrativeExpense"),
    usd("Operating Expenses", "OperatingExpenses", "CostsAndExpenses"),
    usd("Operating Income (Loss)", "OperatingIncomeLoss"),
    usd("Interest Expense", "InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt"),
    usd("Nonoperating Income (Expense)", "NonoperatingIncomeExpense", "OtherNonoperatingIncomeExpense"),
    usd(
      "Income (Loss) Before Income Taxes",
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic",
    ),
    usd("Income Tax Expense (Benefit)", "IncomeTaxExpenseBenefit"),
    usd(
      "Net Income (Loss)",
      "NetIncomeLoss",
      "ProfitLoss",
      "NetIncomeLossAvailableToCommonStockholdersBasic",
    ),
    { line: "EPS Basic", concepts: ["EarningsPerShareBasic"], unit: "USD/shares", kind: "duration" },
    {
      line: "EPS Diluted",
      concepts: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"],
      unit: "USD/shares",
      kind: "duration",
    },
    {
      line: "Weighted Average Shares Basic",
      concepts: ["WeightedAverageNumberOfSharesOutstandingBasic"],
      unit: "shares",
      kind: "duration",
    },
    {
      line: "Weighted Average Shares Diluted",
      concepts: ["WeightedAverageNumberOfDilutedSharesOutstanding"],
      unit: "shares",
      kind: "duration",
    },
  ],
  balance_sheet: [
    bal(
      "Cash and Cash Equivalents",
      "CashAndCashEquivalentsAtCarryingValue",
      "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
      "Cash",
    ),
    bal(
      "Short-Term Investments",
      "ShortTermInvestments",
      "MarketableSecuritiesCurrent",
      "AvailableForSaleSecuritiesDebtSecuritiesCurrent",
    ),
    bal("Accounts Receivable", "AccountsReceivableNetCurrent", "ReceivablesNetCurrent"),
    bal("Inventory", "InventoryNet"),
    bal("Total Current Assets", "AssetsCurrent"),
    bal("Property, Plant and Equipment, Net", "PropertyPlantAndEquipmentNet"),
    bal("Goodwill", "Goodwill"),
    bal("Intangible Assets, Net", "IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"),
    bal("Total Assets", "Assets"),
    bal("Accounts Payable", "AccountsPayableCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent"),
    bal("Short-Term Debt", "DebtCurrent", "LongTermDebtCurrent", "ShortTermBorrowings"),
    bal("Total Current Liabilities", "LiabilitiesCurrent"),
    bal("Long-Term Debt", "LongTermDebtNoncurrent", "LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"),
    bal("Total Liabilities", "Liabilities"),
    bal("Retained Earnings (Accumulated Deficit)", "RetainedEarningsAccumulatedDeficit"),
    bal(
      "Stockholders' Equity",
      "StockholdersEquity",
      "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    ),
    bal("Total Liabilities and Equity", "LiabilitiesAndStockholdersEquity"),
  ],
  cash_flow: [
    usd(
      "Net Cash Provided by (Used in) Operating Activities",
      "NetCashProvidedByUsedInOperatingActivities",
      "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
    ),
    usd(
      "Depreciation and Amortization",
      "DepreciationDepletionAndAmortization",
      "DepreciationAndAmortization",
      "DepreciationAmortizationAndAccretionNet",
      "Depreciation",
    ),
    usd("Share-Based Compensation", "ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"),
    usd(
      "Capital Expenditures",
      "PaymentsToAcquirePropertyPlantAndEquipment",
      "PaymentsToAcquireProductiveAssets",
    ),
    usd(
      "Net Cash Provided by (Used in) Investing Activities",
      "NetCashProvidedByUsedInInvestingActivities",
      "NetCashProvidedByUsedInInvestingActivitiesContinuingOperations",
    ),
    usd("Dividends Paid", "PaymentsOfDividends", "PaymentsOfDividendsCommonStock"),
    usd("Share Repurchases", "PaymentsForRepurchaseOfCommonStock"),
    usd(
      "Net Cash Provided by (Used in) Financing Activities",
      "NetCashProvidedByUsedInFinancingActivities",
      "NetCashProvidedByUsedInFinancingActivitiesContinuingOperations",
    ),
  ],
};

/** Every line by its name, case and punctuation aside, with common names people use for it. */
export function lineByName(name: string): LineSpec | undefined {
  const key = normal(name);
  const all = Object.values(STATEMENT_LINES).flat();
  return (
    all.find((spec) => normal(spec.line) === key) ??
    all.find((spec) => spec.concepts.some((concept) => normal(concept) === key)) ??
    ALIASES[key]
  );
}

function normal(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const find = (line: string) =>
  Object.values(STATEMENT_LINES)
    .flat()
    .find((spec) => spec.line === line) as LineSpec;

const ALIASES: Record<string, LineSpec> = {
  revenues: find("Revenue"),
  sales: find("Revenue"),
  totalrevenue: find("Revenue"),
  netincome: find("Net Income (Loss)"),
  netloss: find("Net Income (Loss)"),
  operatingincome: find("Operating Income (Loss)"),
  ebit: find("Operating Income (Loss)"),
  grossmargin: find("Gross Profit"),
  assets: find("Total Assets"),
  liabilities: find("Total Liabilities"),
  equity: find("Stockholders' Equity"),
  shareholdersequity: find("Stockholders' Equity"),
  cash: find("Cash and Cash Equivalents"),
  operatingcashflow: find("Net Cash Provided by (Used in) Operating Activities"),
  capex: find("Capital Expenditures"),
  researchanddevelopment: find("Research and Development Expense"),
  rd: find("Research and Development Expense"),
  sga: find("Selling, General and Administrative Expense"),
  eps: find("EPS Diluted"),
  dilutedeps: find("EPS Diluted"),
  longtermdebt: find("Long-Term Debt"),
};
