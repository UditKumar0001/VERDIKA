<div align="center">

# ⚡ VERDIKA
### Explainable Multi-Agent AI Credit Underwriting & Risk Engine

*Built for NBFCs, commercial lenders, and fintech risk teams.*

[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-Vite-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Google Gemini](https://img.shields.io/badge/AI-Google%20Gemini-4F46E5?style=for-the-badge&logo=google&logoColor=white)](https://ai.google.dev/)
[![Razorpay](https://img.shields.io/badge/Verification-Razorpay%20FAV-1D4ED8?style=for-the-badge&logo=razorpay&logoColor=white)](https://razorpay.com/)
[![Security](https://img.shields.io/badge/Privacy-SHA--256%20Hashed-059669?style=for-the-badge)](#privacy--zero-trust-document-hashing)

</div>

---

## 🌟 Overview

**Verdika** replaces manual bank-statement spreadsheets and black-box credit rules with an **auditable 5-agent underwriting pipeline**. Merchants submit GSTIN, bank details, and 6-month statements through a dedicated lender gateway (`/apply/:companySlug`), while underwriters, admins, and super admins review deterministic risk scores, adversarial fraud flags, and signed PDF reports in real time.

---

## 🧠 Specialized 5-Agent Architecture

| Agent | Responsibility | Output |
| :--- | :--- | :--- |
| **1. DataAgent** | Validates merchant payloads, parses 6-month bank PDFs, computes cash-flow velocity, and triggers Razorpay verification | Normalized financial metrics (`DSCR`, monthly inflow/outflow) |
| **2. RiskAgent** | Computes calibrated default probability and evaluates Debt Service Coverage Ratio | `riskScore`, risk band, and confidence |
| **3. AdversarialAgent** | Stress-tests statements for pre-application revenue spikes, round-number deposits, and refund smoothing | Manipulation flags (e.g., `+34% 14-day spike`) |
| **4. DecisionRouter** | Triages applications using policy thresholds and adversarial flags | `Auto-Approve`, `Auto-Decline`, or `Human Review` |
| **5. ExplainerAgent** | Generates plain-language reason codes, merchant adverse-action notes, and PDF audit reports | Signed PDF & immutable audit trail |

---

## ✨ Key Platform Features

### 🔐 Authentication, 2FA & Security
- **Email 2FA OTP:** Every sign-in across all roles (`super_admin`, `admin`, `underwriter`, and `merchant`) is protected by a 6-digit persistent SQLite OTP dispatched via **Brevo REST API** or **Gmail SMTP (Nodemailer)**.
- **Password Reset Flow:** Self-service 15-minute JWT password-reset links (`/forgot-password` → `/reset-password`) sent directly to the user's registered email.
- **Role-Based Access Control (RBAC):** Strict tenant isolation across Finance Companies, Underwriters, Merchants, and Platform Super Admins.

### 🏦 Real-Time Bank & Document Verification
- **Razorpay IFSC Lookup & Penny-Drop (FAV):** Validates IFSC branches and verifies account activity and fuzzy beneficiary name matching.
- **Automated PDF Decision Reports:** Whenever an application is **Approved**, **Rejected**, or routed for **Under Review**, Verdika generates a **PDF Decision Report** (`pdfkit`) with the clarified decision reason and attaches it directly to the merchant's email.

### 🛡️ Privacy & Zero-Trust Document Hashing
- **Irreversible SHA-256 Ledger:** Sensitive merchant identifiers (GSTIN, PAN, Bank Account, and uploaded document buffers) are converted into one-way **SHA-256** hashes via `documentHashLedgerService.js` and appended to `data/superadmin_hashed_documents.csv`.
- **Super Admin Export:** Super Admins can download the **Hashed Ledger (CSV)** from the Super Admin Console without ever seeing raw/unhashed merchant document details.

### 🤖 Verdi AI Underwriting Assistant
- **Powered by Google Gemini:** Embedded directly on the landing page (`POST /api/verdi-chat`) with multi-model failover (`gemini-2.5-flash-lite` → `gemini-2.5-flash` → `gemini-flash-lite-latest` → `gemini-flash-latest`) and contextual fallbacks for underwriting, DSCR, bank verification, and fraud checks.

### 🎨 Modern Enterprise UI
- **Landing Page:** Split hero with animated marching-dashed workflow canvas, interactive **Verdika Architecture** diagram, glowing **Verdi AI** prompt bar, **Why Verdika** hover cards, **Key Differentiators** decision-table preview, **Build-First** platform video showcase, and accordion **FAQ**.
- **Portals:** Neumorphic **Sign In** & **Find a Lender** directory (`/apply`), multi-step **Merchant Application Wizard** (`/apply/:companySlug`), **Merchant Dashboard**, **Underwriter Review Queue**, **Finance Company Admin Console**, and **Super Admin Governance Console**.

---

## 🛠️ Tech Stack

- **Frontend:** React, Vite, React Router, Custom CSS Design System (`Space Grotesk` + `Inter` + `JetBrains Mono`)
- **Backend:** Node.js, Express, JWT (`jsonwebtoken`), `bcryptjs`, `pdfkit`, `pdf-parse`, `multer`, `nodemailer`
- **Database:** SQLite (default local/persistent) & PostgreSQL support
- **External Services:** Google Gemini API, Razorpay Fund Account Validation, Brevo Transactional Email / Gmail SMTP
- **Deployment:** Vercel (Frontend) & Render (Backend)

---

## 🚀 Local Setup & Running

### 1. Clone the repository
```bash
git clone https://github.com/UditKumar0001/VERDIKA.git
cd VERDIKA
```

### 2. Configure Backend Environment (`server/.env`)
```env
PORT=5000
NODE_ENV=development
CLIENT_ORIGIN=http://localhost:5173
JWT_SECRET=your_jwt_secret
JWT_EXPIRES_IN=7d
SQLITE_PATH=../data/verdika.sqlite

# AI Assistant
GEMINI_API_KEY=your_gemini_api_key

# Email Delivery (Gmail SMTP or Brevo)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your_gmail@gmail.com
SMTP_PASS=your_16_char_app_password
# BREVO_API_KEY=your_brevo_api_key

# Razorpay Bank Verification
RAZORPAY_KEY_ID=your_razorpay_key_id
RAZORPAY_KEY_SECRET=your_razorpay_key_secret
```

### 3. Install & Start
```bash
# Backend
cd server && npm install && npm start

# Frontend (in a new terminal)
cd client && npm install && npm run dev
```
Open **`http://localhost:5173/`** in your browser.

---

<div align="center">

Built with precision for transparent commercial underwriting • **Verdika**

</div>
