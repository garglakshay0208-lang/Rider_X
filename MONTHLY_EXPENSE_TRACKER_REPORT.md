# Rider X — Monthly & Yearly Travel Expense Tracker Report

**Backend Engine:** `backend-cpp/src/services/expense_tracker.hpp` (`compute_monthly_tracker`, `compute_yearly_tracker`, `format_monthly_report_csv`)  
**API Endpoints:** `GET /api/wallet/analytics/monthly`, `GET /api/wallet/analytics/yearly`, `GET /api/wallet/reports/monthly`  
**Frontend Views:** `frontend/src/components/MonthlyExpenseTracker.tsx` (embedded inside `WalletPage.tsx` Monthly Expenses tab and `AnalyticsPage.tsx`)  

---

## 1. Financial Calculation Methodology

1. **Authoritative Source Tables:**
   - Ride spend is aggregated strictly from **`payments`** where `status IN ('completed', 'refunded')` (excluding `initiated`, `failed`, or cancelled checkout attempts and excluding wallet deposit recharges).
   - Refunds are queried separately from **`refunds`** where `status IN ('completed', 'SUCCESSFUL')` and linked to settled bookings.
2. **Consistent Timezone Month Boundaries:**
   - All PostgreSQL timestamps use `EXTRACT(YEAR|MONTH FROM COALESCE(paid_at, created_at) AT TIME ZONE 'Asia/Kolkata')` (IST, UTC+05:30), preventing midnight UTC boundary drift for rides taken between 00:00–05:30 IST.
3. **Key Financial Metrics Computed (`BIGINT` paise converted to exact ₹):**
   - **Gross Ride Payments:** Sum of settled `payments.amount_paise`.
   - **Refunds Received:** Sum of settled `refunds.amount_paise` within the period.
   - **Net Travel Expenditure:** `max(0, gross_paise - refunds_paise)`.
   - **Average Expenditure per Ride:** `round_inr(gross_paise / completed_rides)`.
   - **Two-Month Comparison:** Computes prior month (or user-selected `compare_year` & `compare_month`) net expenditure, rupee delta, and percentage change.

---

## 2. Analytical Breakdowns & Export Formats

| Capability | Description | Endpoint / UI Trigger |
| :--- | :--- | :--- |
| **Monthly Filters & Comparison** | Year & Month dropdown selectors, automatic prior-month delta badge, Monthly vs Yearly toggle. | `GET /api/wallet/analytics/monthly?year=YYYY&month=MM` |
| **Yearly Expenditure Overview** | 12-month grid with gross, refunds, net total, ride count per month, and click-through to month detail. | `GET /api/wallet/analytics/yearly?year=YYYY` |
| **Weekly Breakdown (`Weeks 1–5`)** | Groups completed rides into calendar weeks (`CEIL(day / 7.0)`) with horizontal spend share bars. | Included in `/api/wallet/analytics/monthly` |
| **Daily Spend History** | Per-date chronological spend list in IST (`YYYY-MM-DD`, rides, gross ₹). | Included in `/api/wallet/analytics/monthly` |
| **Payment Method Breakdown** | Aggregates rides, INR total, and percentage share across `wallet`, `upi`, `cash`, and `card_gateway`. | Included in `/api/wallet/analytics/monthly` |
| **6-Month Rolling Trend** | Trailing 6 months (`label`, `rides`, `gross_inr`, `refunds_inr`, `net_inr`). | Included in `/api/wallet/analytics/monthly` |
| **CSV Report Download** | Escaped UTF-8 `.csv` attachment summarizing period totals, payment method shares, and ride ledger lines. | `GET /api/wallet/reports/monthly?year=YYYY&month=MM&format=csv` |
| **Print / PDF View** | Clean browser print dialog (`window.print()`) formatting light tracker cards cleanly to PDF. | `Print / PDF` button in `MonthlyExpenseTracker.tsx` |

---

## 3. Observed Verification Results

- **C++ Unit Suite (`RiderXCxxUnitTests`):** Verified `month_short_label()`, `prev_year_month()`, CSV escaping (`csv_escape()`), and formatted CSV summary output (`Net Travel Expenditure (INR),3200.00`).
- **Frontend Unit Suite (`vitest run`):** Verified `MonthlyExpenseReport` contract & arithmetic invariant (`gross - refunds == net`) in `frontend/src/__tests__/wallet.test.ts`.
- **Live PostgreSQL 18 + C++20 E2E (`wallet_v3_comprehensive_tests.py` `[PASS 18-20]`):**
  - Settled 2 Wallet rides + 1 external UPI ride in IST, cancelled 1 Wallet ride (`SUCCESSFUL` wallet refund) and 1 external UPI ride (`PROCESSING` external refund not counted prematurely as wallet cash), and left failed/cancelled UPI deposits in `wallet_recharges`.
  - Confirmed `completed_rides == 3`, `refunds_received_inr` equalled confirmed refund only, `net_expenditure_inr == gross - refunds`, CSV download returned `200 OK`, and `/api/wallet/analytics/yearly` returned 12 valid months.
