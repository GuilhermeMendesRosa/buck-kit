//! Regras puras do domínio: meses, séries e o balanço do mês (ADR 0011).

use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize, Serializer};
use sqlx::Sqlite;
use utoipa::ToSchema;

/// Um mês do calendário, guardado como número de meses desde o ano 0.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct Month(i32);

impl Month {
    pub fn prev(self) -> Month {
        Month(self.0 - 1)
    }

    pub fn next(self) -> Month {
        Month(self.0 + 1)
    }

    /// Quantos meses `self` está depois de `earlier`.
    pub fn months_since(self, earlier: Month) -> i32 {
        self.0 - earlier.0
    }
}

#[derive(Debug, PartialEq)]
pub struct InvalidMonth;

impl FromStr for Month {
    type Err = InvalidMonth;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let (year, month) = s.split_once('-').ok_or(InvalidMonth)?;
        let digits = |p: &str, len: usize| p.len() == len && p.bytes().all(|b| b.is_ascii_digit());
        if !digits(year, 4) || !digits(month, 2) {
            return Err(InvalidMonth);
        }
        let (year, month): (i32, i32) = (year.parse().unwrap(), month.parse().unwrap());
        if !(1..=12).contains(&month) {
            return Err(InvalidMonth);
        }
        Ok(Month(year * 12 + month - 1))
    }
}

impl fmt::Display for Month {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:04}-{:02}", self.0 / 12, self.0 % 12 + 1)
    }
}

impl Serialize for Month {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

impl sqlx::Type<Sqlite> for Month {
    fn type_info() -> <Sqlite as sqlx::Database>::TypeInfo {
        <String as sqlx::Type<Sqlite>>::type_info()
    }
}

impl<'r> sqlx::Decode<'r, Sqlite> for Month {
    fn decode(
        value: <Sqlite as sqlx::Database>::ValueRef<'r>,
    ) -> Result<Self, sqlx::error::BoxDynError> {
        let text = <&str as sqlx::Decode<Sqlite>>::decode(value)?;
        Ok(text.parse().map_err(|_| format!("invalid month: {text}"))?)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
pub enum IncomeKind {
    Fixed,
    Variable,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
pub enum ExpenseKind {
    Recurring,
    Installment,
    OneOff,
    Estimate,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
pub enum Payment {
    Credit,
    Debit,
}

/// Categoria de gasto (lista fixa da migration).
#[derive(Clone, Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct Category {
    pub id: i64,
    pub emoji: String,
    pub name: String,
}

/// Entrada fixa (série: `start_month`..`end_month`) ou variável (`month` e `date`).
#[derive(Clone, Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct Income {
    pub id: i64,
    pub name: String,
    pub amount_cents: i64,
    pub kind: IncomeKind,
    #[schema(value_type = Option<String>, example = "2026-12")]
    pub month: Option<Month>,
    #[schema(example = "2026-12-03")]
    pub date: Option<String>,
    #[schema(value_type = Option<String>, example = "2026-12")]
    pub start_month: Option<Month>,
    #[schema(value_type = Option<String>, example = "2027-06")]
    pub end_month: Option<Month>,
    /// Parte da entrada variável que vai pro limite (ADR 0013); 0 na fixa.
    pub released_cents: i64,
}

/// Gasto. Recorrente e estimativa são séries; parcelamento é `start_month` + `installments`;
/// pontual tem `month` e `date`. Valor negativo é cashback.
#[derive(Clone, Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct Expense {
    pub id: i64,
    pub name: String,
    pub amount_cents: i64,
    pub kind: ExpenseKind,
    pub payment: Payment,
    pub category_id: i64,
    #[schema(value_type = Option<String>, example = "2026-12")]
    pub month: Option<Month>,
    #[schema(example = "2026-12-03")]
    pub date: Option<String>,
    #[schema(value_type = Option<String>, example = "2026-12")]
    pub start_month: Option<Month>,
    #[schema(value_type = Option<String>, example = "2027-06")]
    pub end_month: Option<Month>,
    pub installments: Option<i64>,
    /// Gasto planejado: registrado, mas fora do limite do mês (ADR 0013).
    pub planned: bool,
}

/// Antecipação de `count` parcelas de uma compra no mês, com desconto (ADR 0012).
#[derive(Clone, Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct Prepayment {
    pub id: i64,
    pub expense_id: i64,
    #[schema(value_type = String, example = "2027-02")]
    pub month: Month,
    pub count: i64,
    pub discount_cents: i64,
}

/// Parcela k de N exibida no mês.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, ToSchema)]
pub struct InstallmentNumber {
    pub number: i64,
    pub total: i64,
    /// Parcelas antecipadas (as últimas) em meses até este.
    pub prepaid: i64,
}

/// Antecipação feita no mês: `amount_cents` = `count` × parcela − desconto.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, ToSchema)]
pub struct PrepaymentInMonth {
    pub id: i64,
    pub count: i64,
    pub discount_cents: i64,
    pub amount_cents: i64,
}

#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct ExpenseInMonth {
    #[serde(flatten)]
    pub expense: Expense,
    pub installment: Option<InstallmentNumber>,
    pub prepayment: Option<PrepaymentInMonth>,
}

#[derive(Clone, Debug, sqlx::FromRow)]
pub struct Goal {
    pub month: Month,
    pub savings_goal_cents: i64,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, ToSchema)]
pub struct MonthSummary {
    /// Σ entradas fixas + Σ entradas variáveis do mês.
    pub income_cents: i64,
    /// Σ entradas fixas do mês.
    pub fixed_income_cents: i64,
    /// Σ do liberado pro limite das entradas variáveis do mês.
    pub released_cents: i64,
    pub savings_goal_cents: i64,
    /// Entradas fixas − Meta de poupança + Variáveis liberadas (ADR 0013).
    pub limit_cents: i64,
    /// Σ dos gastos não planejados do mês, estimativas inclusive.
    pub spent_cents: i64,
    /// Σ dos gastos planejados do mês (fora do limite).
    pub planned_cents: i64,
    /// Limite − Gasto.
    pub remaining_cents: i64,
}

#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct MonthView {
    #[schema(value_type = String, example = "2026-12")]
    pub month: Month,
    pub summary: MonthSummary,
    pub incomes: Vec<Income>,
    pub expenses: Vec<ExpenseInMonth>,
}

/// Uma série (recorrente, estimativa, entrada fixa) vale de `start` até `end`, inclusive.
pub fn series_applies(start: Month, end: Option<Month>, month: Month) -> bool {
    start <= month && end.is_none_or(|end| month <= end)
}

/// Número k da parcela no mês (de 1 a `total`), ou `None` fora do parcelamento.
pub fn installment_number(start: Month, total: i64, month: Month) -> Option<i64> {
    let k = i64::from(month.months_since(start)) + 1;
    (1..=total).contains(&k).then_some(k)
}

/// Parcelas antecipadas nos meses que satisfazem `when`.
fn prepaid_count(prepayments: &[Prepayment], when: impl Fn(Month) -> bool) -> i64 {
    prepayments
        .iter()
        .filter(|p| when(p.month))
        .map(|p| p.count)
        .sum()
}

/// Número k da parcela no mês, sem as últimas já antecipadas em meses anteriores.
pub fn effective_installment(
    start: Month,
    total: i64,
    prepayments: &[Prepayment],
    month: Month,
) -> Option<i64> {
    let k = installment_number(start, total, month)?;
    (k <= total - prepaid_count(prepayments, |m| m < month)).then_some(k)
}

/// Quantas parcelas sobram depois da do mês (o máximo para antecipar nele), ou `None` sem parcela.
pub fn prepayable(
    start: Month,
    total: i64,
    prepayments: &[Prepayment],
    month: Month,
) -> Option<i64> {
    let k = effective_installment(start, total, prepayments, month)?;
    Some(total - prepaid_count(prepayments, |m| m < month) - k)
}

/// Cada antecipação do conjunto ainda cabe, considerando as de meses anteriores a ela.
pub fn prepayments_fit(start: Month, total: i64, prepayments: &[Prepayment]) -> bool {
    prepayments
        .iter()
        .all(|p| prepayable(start, total, prepayments, p.month).is_some_and(|max| p.count <= max))
}

pub fn income_applies(income: &Income, month: Month) -> bool {
    match income.kind {
        IncomeKind::Variable => income.month == Some(month),
        IncomeKind::Fixed => income
            .start_month
            .is_some_and(|start| series_applies(start, income.end_month, month)),
    }
}

/// O gasto como aparece no mês, ou `None` se ele não cai no mês. `prepayments` são as
/// antecipações da compra.
pub fn expense_for_month(
    expense: &Expense,
    prepayments: &[Prepayment],
    month: Month,
) -> Option<ExpenseInMonth> {
    let installment = match expense.kind {
        ExpenseKind::OneOff => (expense.month == Some(month)).then_some(None)?,
        ExpenseKind::Recurring | ExpenseKind::Estimate => {
            series_applies(expense.start_month?, expense.end_month, month).then_some(None)?
        }
        ExpenseKind::Installment => {
            let total = expense.installments?;
            let number = effective_installment(expense.start_month?, total, prepayments, month)?;
            let prepaid = prepaid_count(prepayments, |m| m <= month);
            Some(InstallmentNumber {
                number,
                total,
                prepaid,
            })
        }
    };
    let prepayment = installment.and_then(|_| {
        let p = prepayments.iter().find(|p| p.month == month)?;
        Some(PrepaymentInMonth {
            id: p.id,
            count: p.count,
            discount_cents: p.discount_cents,
            amount_cents: p.count * expense.amount_cents - p.discount_cents,
        })
    });
    Some(ExpenseInMonth {
        expense: expense.clone(),
        installment,
        prepayment,
    })
}

/// Meta de poupança do mês: a última definida até ele, ou 0.
pub fn savings_goal_for(goals: &[Goal], month: Month) -> i64 {
    goals
        .iter()
        .filter(|goal| goal.month <= month)
        .max_by_key(|goal| goal.month)
        .map_or(0, |goal| goal.savings_goal_cents)
}

/// Balanço a partir das entradas e gastos que já caem no mês.
pub fn summarize(
    incomes: &[Income],
    expenses: &[ExpenseInMonth],
    savings_goal_cents: i64,
) -> MonthSummary {
    let income_cents = incomes.iter().map(|income| income.amount_cents).sum();
    let fixed_income_cents = incomes
        .iter()
        .filter(|income| income.kind == IncomeKind::Fixed)
        .map(|income| income.amount_cents)
        .sum::<i64>();
    let released_cents = incomes.iter().map(|income| income.released_cents).sum();
    let month_cents = |planned: bool| {
        expenses
            .iter()
            .filter(|e| e.expense.planned == planned)
            .map(|e| e.expense.amount_cents + e.prepayment.map_or(0, |p| p.amount_cents))
            .sum::<i64>()
    };
    let spent_cents = month_cents(false);
    let limit_cents = fixed_income_cents - savings_goal_cents + released_cents;
    MonthSummary {
        income_cents,
        fixed_income_cents,
        released_cents,
        savings_goal_cents,
        limit_cents,
        spent_cents,
        planned_cents: month_cents(true),
        remaining_cents: limit_cents - spent_cents,
    }
}

/// Monta a visão do mês a partir de todos os lançamentos e metas.
pub fn month_view(
    month: Month,
    incomes: &[Income],
    expenses: &[Expense],
    prepayments: &[Prepayment],
    goals: &[Goal],
) -> MonthView {
    let incomes: Vec<Income> = incomes
        .iter()
        .filter(|income| income_applies(income, month))
        .cloned()
        .collect();
    let expenses: Vec<ExpenseInMonth> = expenses
        .iter()
        .filter_map(|expense| {
            let own: Vec<Prepayment> = prepayments
                .iter()
                .filter(|p| p.expense_id == expense.id)
                .cloned()
                .collect();
            expense_for_month(expense, &own, month)
        })
        .collect();
    let summary = summarize(&incomes, &expenses, savings_goal_for(goals, month));
    MonthView {
        month,
        summary,
        incomes,
        expenses,
    }
}

/// Quanto foi para uma categoria no mês, planejado e antecipação inclusos.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, ToSchema)]
pub struct CategorySpend {
    pub category_id: i64,
    pub cents: i64,
}

/// Gasto não planejado do mês por tipo.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, ToSchema)]
pub struct KindTotals {
    pub recurring: i64,
    pub installment: i64,
    pub one_off: i64,
    pub estimate: i64,
}

/// Um mês da série da Análise.
#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct MonthTrend {
    #[schema(value_type = String, example = "2026-12")]
    pub month: Month,
    pub summary: MonthSummary,
    pub kinds: KindTotals,
    /// Maior gasto primeiro, sem categorias zeradas.
    pub categories: Vec<CategorySpend>,
}

fn month_trend(view: MonthView) -> MonthTrend {
    let mut kinds = KindTotals::default();
    let mut by_category = std::collections::BTreeMap::<i64, i64>::new();
    for e in &view.expenses {
        let cents = e.expense.amount_cents + e.prepayment.map_or(0, |p| p.amount_cents);
        *by_category.entry(e.expense.category_id).or_default() += cents;
        if e.expense.planned {
            continue;
        }
        let kind = match e.expense.kind {
            ExpenseKind::Recurring => &mut kinds.recurring,
            ExpenseKind::Installment => &mut kinds.installment,
            ExpenseKind::OneOff => &mut kinds.one_off,
            ExpenseKind::Estimate => &mut kinds.estimate,
        };
        *kind += cents;
    }
    let mut categories: Vec<CategorySpend> = by_category
        .into_iter()
        .filter(|&(_, cents)| cents != 0)
        .map(|(category_id, cents)| CategorySpend { category_id, cents })
        .collect();
    categories.sort_by_key(|c| std::cmp::Reverse(c.cents));
    MonthTrend {
        month: view.month,
        summary: view.summary,
        kinds,
        categories,
    }
}

/// Os `months` meses até `to`, do mais antigo ao mais novo, sem os meses vazios (sem entrada
/// nem gasto) do começo.
pub fn trends(
    to: Month,
    months: i32,
    incomes: &[Income],
    expenses: &[Expense],
    prepayments: &[Prepayment],
    goals: &[Goal],
) -> Vec<MonthTrend> {
    (0..months)
        .rev()
        .map(|back| month_view(Month(to.0 - back), incomes, expenses, prepayments, goals))
        .skip_while(|view| view.incomes.is_empty() && view.expenses.is_empty())
        .map(month_trend)
        .collect()
}

/// O que fazer com uma série editada ou removida a partir de `at` (vale daqui pra frente).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum SeriesChange {
    /// A série começa em `at` (ou depois): editar substitui, remover apaga.
    Replace,
    /// Encerra a série no mês dado (`at − 1`); a edição cria outra a partir de `at`.
    EndAt(Month),
}

/// `None` quando a série já acabou antes de `at`: não há o que editar nem remover nesse mês.
pub fn split_series_at(start: Month, end: Option<Month>, at: Month) -> Option<SeriesChange> {
    if end.is_some_and(|end| end < at) {
        None
    } else if at <= start {
        Some(SeriesChange::Replace)
    } else {
        Some(SeriesChange::EndAt(at.prev()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(s: &str) -> Month {
        s.parse().unwrap()
    }

    #[test]
    fn month_parses_and_prints_yyyy_mm() {
        assert_eq!(m("2026-12").to_string(), "2026-12");
        assert_eq!(m("2026-12").next().to_string(), "2027-01");
        assert_eq!(m("2027-01").prev().to_string(), "2026-12");
        assert_eq!(m("2027-02").months_since(m("2026-12")), 2);
        for bad in [
            "2026-13", "2026-00", "2026-1", "26-12", "abcd-ef", "2026/12", "",
        ] {
            assert_eq!(bad.parse::<Month>(), Err(InvalidMonth), "{bad}");
        }
    }

    #[test]
    fn series_applies_within_range_only() {
        let start = m("2026-12");
        assert!(!series_applies(start, None, m("2026-11")));
        assert!(series_applies(start, None, m("2026-12")));
        assert!(series_applies(start, None, m("2030-01")));
        let end = Some(m("2027-02"));
        assert!(series_applies(start, end, m("2027-02")));
        assert!(!series_applies(start, end, m("2027-03")));
    }

    #[test]
    fn installment_number_for_month() {
        let start = m("2026-12");
        assert_eq!(installment_number(start, 12, m("2026-11")), None);
        assert_eq!(installment_number(start, 12, m("2026-12")), Some(1));
        assert_eq!(installment_number(start, 12, m("2027-02")), Some(3));
        assert_eq!(installment_number(start, 12, m("2027-11")), Some(12));
        assert_eq!(installment_number(start, 12, m("2027-12")), None);
    }

    fn goal(month: &str, cents: i64) -> Goal {
        Goal {
            month: m(month),
            savings_goal_cents: cents,
        }
    }

    #[test]
    fn savings_goal_inherits_latest_definition() {
        assert_eq!(savings_goal_for(&[], m("2026-12")), 0);
        let goals = [goal("2027-03", 300_000), goal("2026-12", 200_000)];
        assert_eq!(savings_goal_for(&goals, m("2026-11")), 0);
        assert_eq!(savings_goal_for(&goals, m("2026-12")), 200_000);
        assert_eq!(savings_goal_for(&goals, m("2027-02")), 200_000);
        assert_eq!(savings_goal_for(&goals, m("2027-03")), 300_000);
        assert_eq!(savings_goal_for(&goals, m("2028-01")), 300_000);
    }

    fn income(cents: i64) -> Income {
        Income {
            id: 1,
            name: "Salário".into(),
            amount_cents: cents,
            kind: IncomeKind::Fixed,
            month: None,
            date: None,
            start_month: Some(m("2026-01")),
            end_month: None,
            released_cents: 0,
        }
    }

    fn spent(kind: ExpenseKind, cents: i64) -> ExpenseInMonth {
        ExpenseInMonth {
            expense: Expense {
                id: 1,
                name: "Gasto".into(),
                amount_cents: cents,
                kind,
                payment: Payment::Credit,
                category_id: 17,
                month: None,
                date: None,
                start_month: None,
                end_month: None,
                installments: None,
                planned: false,
            },
            installment: None,
            prepayment: None,
        }
    }

    #[test]
    fn summary_limit_and_remaining() {
        let incomes = [income(1_000_000), income(250_000)];
        let expenses = [
            spent(ExpenseKind::Recurring, 100_000),
            spent(ExpenseKind::Installment, 50_000),
            spent(ExpenseKind::OneOff, 20_000),
            spent(ExpenseKind::OneOff, -1_530),
            spent(ExpenseKind::Estimate, 30_000),
        ];
        assert_eq!(
            summarize(&incomes, &expenses, 300_000),
            MonthSummary {
                income_cents: 1_250_000,
                fixed_income_cents: 1_250_000,
                released_cents: 0,
                savings_goal_cents: 300_000,
                limit_cents: 950_000,
                spent_cents: 198_470,
                planned_cents: 0,
                remaining_cents: 751_530,
            }
        );
    }

    #[test]
    fn summary_counts_only_released_part_of_variable_income() {
        let thirteenth = Income {
            kind: IncomeKind::Variable,
            released_cents: 200_000,
            ..income(1_000_000)
        };
        let summary = summarize(&[income(1_000_000), thirteenth], &[], 500_000);
        assert_eq!(summary.income_cents, 2_000_000);
        assert_eq!(summary.fixed_income_cents, 1_000_000);
        assert_eq!(summary.released_cents, 200_000);
        assert_eq!(summary.limit_cents, 700_000);
        assert_eq!(summary.remaining_cents, 700_000);
    }

    fn notebook() -> Expense {
        Expense {
            installments: Some(12),
            start_month: Some(m("2026-12")),
            ..spent(ExpenseKind::Installment, 45_000).expense
        }
    }

    fn prepayment(month: &str, count: i64, discount_cents: i64) -> Prepayment {
        Prepayment {
            id: 1,
            expense_id: 1,
            month: m(month),
            count,
            discount_cents,
        }
    }

    #[test]
    fn installments_shrink_after_prepayment() {
        let prepayments = [prepayment("2027-02", 4, 4_000)];
        let shown = |month: &str| expense_for_month(&notebook(), &prepayments, m(month));

        let before = shown("2027-01").unwrap();
        assert_eq!(
            before.installment,
            Some(InstallmentNumber {
                number: 2,
                total: 12,
                prepaid: 0
            })
        );
        assert_eq!(before.prepayment, None);

        let at = shown("2027-02").unwrap();
        assert_eq!(
            at.installment,
            Some(InstallmentNumber {
                number: 3,
                total: 12,
                prepaid: 4
            })
        );
        assert_eq!(
            at.prepayment,
            Some(PrepaymentInMonth {
                id: 1,
                count: 4,
                discount_cents: 4_000,
                amount_cents: 176_000,
            })
        );

        for (month, number) in [("2027-03", 4), ("2027-07", 8)] {
            let after = shown(month).unwrap();
            assert_eq!(after.installment.unwrap().number, number, "{month}");
            assert_eq!(after.installment.unwrap().prepaid, 4, "{month}");
            assert_eq!(after.prepayment, None, "{month}");
        }
        assert!(shown("2027-08").is_none());
        assert!(shown("2027-11").is_none());
    }

    #[test]
    fn prepayments_fit_validates_whole_set() {
        let (start, total) = (m("2026-12"), 12);
        let fits = |set: &[Prepayment]| prepayments_fit(start, total, set);
        assert!(fits(&[]));
        assert!(fits(&[prepayment("2027-02", 9, 0)]));
        assert!(!fits(&[prepayment("2027-02", 10, 0)]));
        assert!(!fits(&[prepayment("2026-11", 1, 0)]));
        assert!(!fits(&[prepayment("2027-11", 1, 0)]));
        assert!(fits(&[
            prepayment("2027-02", 4, 0),
            prepayment("2027-04", 3, 0)
        ]));
        assert!(!fits(&[
            prepayment("2027-04", 3, 0),
            prepayment("2027-02", 5, 0)
        ]));
        assert!(!fits(&[
            prepayment("2027-07", 1, 0),
            prepayment("2027-02", 5, 0)
        ]));
        assert_eq!(prepayable(start, total, &[], m("2027-02")), Some(9));
        assert_eq!(
            prepayable(start, total, &[prepayment("2027-02", 4, 0)], m("2027-03")),
            Some(4)
        );
        assert_eq!(prepayable(start, total, &[], m("2027-12")), None);
    }

    #[test]
    fn summary_counts_prepayment() {
        let prepayments = [prepayment("2027-02", 4, 4_000)];
        let expenses = [expense_for_month(&notebook(), &prepayments, m("2027-02")).unwrap()];
        assert_eq!(summarize(&[], &expenses, 0).spent_cents, 221_000);
    }

    #[test]
    fn summary_leaves_planned_expenses_out_of_limit() {
        let mut iphone = spent(ExpenseKind::OneOff, 500_000);
        iphone.expense.planned = true;
        let expenses = [iphone, spent(ExpenseKind::OneOff, 100_000)];
        let summary = summarize(&[income(1_000_000)], &expenses, 300_000);
        assert_eq!(summary.spent_cents, 100_000);
        assert_eq!(summary.planned_cents, 500_000);
        assert_eq!(summary.remaining_cents, 600_000);
    }

    #[test]
    fn planned_prepayment_stays_out_of_limit() {
        let planned = Expense {
            planned: true,
            ..notebook()
        };
        let prepayments = [prepayment("2027-02", 4, 4_000)];
        let expenses = [expense_for_month(&planned, &prepayments, m("2027-02")).unwrap()];
        let summary = summarize(&[], &expenses, 0);
        assert_eq!(summary.spent_cents, 0);
        assert_eq!(summary.planned_cents, 221_000);
    }

    fn one_off(id: i64, category_id: i64, month: &str, cents: i64) -> Expense {
        Expense {
            id,
            category_id,
            month: Some(m(month)),
            ..spent(ExpenseKind::OneOff, cents).expense
        }
    }

    #[test]
    fn trends_cuts_empty_leading_months() {
        let expenses = [one_off(1, 6, "2026-09", 10_000)];
        let series = trends(m("2026-12"), 6, &[], &expenses, &[], &[]);
        let months: Vec<String> = series.iter().map(|t| t.month.to_string()).collect();
        assert_eq!(months, ["2026-09", "2026-10", "2026-11", "2026-12"]);
    }

    #[test]
    fn trends_keeps_empty_month_in_the_middle() {
        let expenses = [
            one_off(1, 6, "2026-10", 10_000),
            one_off(2, 6, "2026-12", 20_000),
        ];
        let series = trends(m("2026-12"), 3, &[], &expenses, &[], &[]);
        assert_eq!(series.len(), 3);
        assert_eq!(series[1].month, m("2026-11"));
        assert_eq!(series[1].summary, summarize(&[], &[], 0));
        assert!(series[1].categories.is_empty());
        assert_eq!(series[2].summary.spent_cents, 20_000);
    }

    #[test]
    fn trends_sums_planned_and_prepayment_into_category() {
        let planned = Expense {
            planned: true,
            ..one_off(2, 6, "2027-02", 500_000)
        };
        let expenses = [notebook(), planned];
        let prepayments = [prepayment("2027-02", 4, 4_000)];
        let series = trends(m("2027-02"), 1, &[], &expenses, &prepayments, &[]);
        let feb = &series[0];
        assert_eq!(
            feb.categories,
            [
                CategorySpend {
                    category_id: 6,
                    cents: 500_000
                },
                CategorySpend {
                    category_id: 17,
                    cents: 221_000
                },
            ]
        );
        assert_eq!(
            feb.kinds,
            KindTotals {
                recurring: 0,
                installment: 221_000,
                one_off: 0,
                estimate: 0
            }
        );
        assert_eq!(feb.summary.planned_cents, 500_000);
    }

    #[test]
    fn trends_splits_unplanned_spend_by_kind() {
        let series_from = |id, kind, cents| Expense {
            id,
            start_month: Some(m("2026-12")),
            ..spent(kind, cents).expense
        };
        let expenses = [
            series_from(1, ExpenseKind::Recurring, 10_000),
            series_from(2, ExpenseKind::Estimate, 3_000),
            one_off(3, 6, "2026-12", 700),
        ];
        let series = trends(m("2026-12"), 1, &[], &expenses, &[], &[]);
        assert_eq!(
            series[0].kinds,
            KindTotals {
                recurring: 10_000,
                installment: 0,
                one_off: 700,
                estimate: 3_000
            }
        );
    }

    #[test]
    fn trends_orders_categories_by_amount() {
        let expenses = [
            one_off(1, 3, "2026-12", 1_000),
            one_off(2, 9, "2026-12", 5_000),
            one_off(3, 3, "2026-12", 7_000),
            one_off(4, 4, "2026-12", 2_000),
            one_off(5, 4, "2026-12", -2_000),
        ];
        let series = trends(m("2026-12"), 1, &[income(100_000)], &expenses, &[], &[]);
        let order: Vec<(i64, i64)> = series[0]
            .categories
            .iter()
            .map(|c| (c.category_id, c.cents))
            .collect();
        assert_eq!(order, [(3, 8_000), (9, 5_000)]);
    }

    #[test]
    fn split_series_from_month() {
        assert_eq!(
            split_series_at(m("2026-12"), None, m("2026-12")),
            Some(SeriesChange::Replace)
        );
        assert_eq!(
            split_series_at(m("2026-12"), None, m("2027-02")),
            Some(SeriesChange::EndAt(m("2027-01")))
        );
        let end = Some(m("2027-02"));
        assert_eq!(
            split_series_at(m("2026-12"), end, m("2027-02")),
            Some(SeriesChange::EndAt(m("2027-01")))
        );
        assert_eq!(split_series_at(m("2026-12"), end, m("2027-03")), None);
    }
}
