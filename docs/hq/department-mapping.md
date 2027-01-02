<!-- GENERATED FILE - DO NOT EDIT. cd services/central-admin-api && npm run hq:contract -- --write -->

# The 40 departments and the older department values

Templates are fixed. A company's departments start as PLANNED and become active only after an approved lead is appointed.

| Code | Division | Department | Lead | Reports to | Specialist tools | Suggested units | Older values |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D01 | EXECUTIVE | Executive Office | Chief of Staff | Group CEO | Phase P02 | Executive Support, Briefings |  |
| D02 | EXECUTIVE | Corporate Strategy and Business Development | Strategy Director | Strategy executive | Phase P02 | Strategy Research, Business Development |  |
| D03 | EXECUTIVE | Enterprise Project Management Office | PMO Director | COO | Phase P02 | Portfolio Office, Project Delivery |  |
| D04 | PRODUCT | Product Management | Product Director | Chief Product Officer | Phase P02 | Product Management, Product Operations |  |
| D05 | PRODUCT | Product Design and User Experience | Head of Design | Chief Product Officer | Phase P02 | User Research, Product Design |  |
| D06 | PRODUCT | Research, Innovation and New Ventures | Innovation Director | Chief Product Officer | Phase P02 | Venture Studio, Experiments |  |
| D07 | TECHNOLOGY | Software Engineering | Engineering Director | CTO | Phase P02 | Engineering Delivery, Code Review | DEVELOPMENT |
| D08 | TECHNOLOGY | Enterprise Architecture and Integration | Chief Architect | CTO | Phase P02 | Architecture Standards, Integration |  |
| D09 | TECHNOLOGY | Cloud Infrastructure, DevOps and Reliability | Reliability lead | CTO | Phase P05 | Platform Operations, Incident Response |  |
| D10 | TECHNOLOGY | Quality Assurance and Release Management | Quality Director | CTO | Phase P02 | Testing, Release Management |  |
| D11 | TECHNOLOGY | Internal IT and Employee Technology | IT service lead | CTO | Phase P01 | Service Desk, Devices and Workplace |  |
| D12 | DATA_AI | Artificial Intelligence and Machine Learning | Head of AI | Strategy, Data and AI executive | Phase P05 | Model Evaluation, AI Operations |  |
| D13 | DATA_AI | Data Engineering and Governance | Data Governance lead | Strategy, Data and AI executive | Phase P05 | Data Engineering, Data Stewardship |  |
| D14 | DATA_AI | Business Intelligence and Performance Analytics | BI Director | Strategy, Data and AI executive | Phase P05 | Reporting, Performance Analysis |  |
| D15 | FINANCE | Finance and Accounting | Financial Controller | CFO | Phase P03 | Receivables, Payables, Close and Reporting | FINANCE |
| D16 | FINANCE | Treasury and Corporate Payments | Treasury Director | CFO | Phase P03 | Cash Planning, Payment Preparation, Settlement Review |  |
| D17 | FINANCE | Financial Planning, Budgeting and Investment | Planning Director | CFO | Phase P03 | Budgeting, Investment Analysis |  |
| D18 | FINANCE | Taxation and Statutory Finance | Tax lead | CFO | Phase P03 | Tax Filing, Remittance Review |  |
| D19 | PEOPLE | HR and Employee Administration | HR Director | Chief People Officer | Phase P02 | HR Partners, Employee Services, Employee Relations | HR |
| D20 | PEOPLE | Talent Acquisition and Workforce Planning | Recruitment lead | Chief People Officer | Phase P02 | Recruitment, Workforce Planning, Onboarding |  |
| D21 | PEOPLE | Compensation, Benefits and Payroll | Payroll lead | Chief People Officer | Phase P03 | Payroll, Benefits |  |
| D22 | PEOPLE | Learning, Development and Performance | Learning lead | Chief People Officer | Phase P02 | Training, Performance |  |
| D23 | COMMERCIAL | Marketing and Growth | CMO | Group CEO (or HoD → CMO) | Phase P04 | Campaigns, Email Marketing, Growth Analysis, Media Buying, Referrals | MARKETING, SOCIAL_MEDIA |
| D24 | COMMERCIAL | Brand, Creative and Corporate Communications | Brand Director | CMO | Phase P04 | Creative, Corporate Communications |  |
| D25 | COMMERCIAL | Sales and Revenue Operations | Sales Director | Chief Commercial Officer | Phase P04 | Accounts, Sales Operations |  |
| D26 | COMMERCIAL | Partnerships and Merchant Development | Partnerships Director | Chief Commercial Officer | Phase P04 | Merchant Acquisition, Partner Management |  |
| D27 | OPERATIONS | Corporate Operations | Operations Director | COO | Phase P04 | Shifts, Dispatch, Quality | OPERATIONS, CF_MEET_OPERATIONS |
| D28 | OPERATIONS | Customer Experience and Support | Customer Experience lead | COO | Phase P04 | Support Queues, Escalations, Complaints | CUSTOMER_CARE |
| D29 | OPERATIONS | Procurement and Supplier Management | Procurement lead | COO | Phase P04 | Sourcing, Supplier Review, Contracts |  |
| D30 | OPERATIONS | Inventory, Warehousing and Supply Chain | Supply chain lead | COO | Phase P04 | Warehousing, Stock Control, Distribution |  |
| D31 | OPERATIONS | Facilities, Assets and Maintenance | Facilities lead | COO | Phase P04 | Sites, Assets, Maintenance |  |
| D32 | OPERATIONS | Fleet, Transport and Field Operations | Fleet lead | COO | Phase P04 | Fleet, Field Operations |  |
| D33 | OPERATIONS | Regional and Branch Operations | Regional director | COO | Phase P04 | Country Operations, Branches |  |
| D34 | LEGAL | Legal Affairs | Legal Director | Chief Legal Officer | Phase P01 | Counsel, Contracts, Disputes |  |
| D35 | LEGAL | Corporate Administration, Secretariat and Records | Company Secretary | Legal and the governing body | Phase P01 | Board Support, Records |  |
| D36 | RISK | Enterprise Risk and Regulatory Compliance | Risk and Compliance lead | Risk and Compliance executive | Phase P05 | Risk, Compliance |  |
| D37 | RISK | Verification, Fraud Prevention, Trust and Safety | Trust and Safety lead | Risk and Compliance executive | Phase P04 | Verification Review, Fraud Analysis, Appeals | VERIFICATION |
| D38 | SECURITY | Information Security and Cybersecurity | Security Director | Chief Information Security Officer | Phase P01 | Access Review, Security Monitoring, Incident Response |  |
| D39 | SECURITY | Physical Security, Health and Workplace Safety | Workplace safety lead | COO | Phase P04 | Site Security, Workplace Safety |  |
| D40 | SECURITY | Internal Audit and Corporate Investigations | Chief Audit Executive | Audit and Risk Committee | Phase P05 | Audit, Investigations |  |

## Older values

These are suggestions for a reviewer. None is applied by itself. Team-lead flags, tiers and product access are never turned into an office.

| Older value | Suggested | Other candidates | What the reviewer checks |
| --- | --- | --- | --- |
| FINANCE | D15 | D16, D17, D18, D21 | Separate treasury, planning, tax and payroll by verified duties. Signing powers are never inferred. |
| DEVELOPMENT | D07 | D08, D09, D10, D11 | Architecture, reliability, quality and IT need relevant evidence. |
| CUSTOMER_CARE | D28 |  | Name the exact queues. No unrelated customer or product access. |
| MARKETING | D23 | D24 | Keep only authorized brands and channels. Brand needs its own mandate. |
| SOCIAL_MEDIA | D23 | D24 | Social unit or publishing responsibility after review. Sender and channel limits stay. |
| EXECUTIVE | none: review needed | D01 | Review the named office and legal entity. Never an automatic Founder assignment. |
| MANAGEMENT | none: review needed |  | Map from actual duties and an effective appointment. Ambiguous records stay in review. |
| HR | D19 | D20, D21, D22 | Recruiting, payroll and learning need distinct duties and field access. |
| VERIFICATION | D37 |  | Confirm product, case family, market, tenant and reviewer scope separately. |
| RTC | none: review needed | D27, D28, D09 | Keep the product capability separate. Map to the actual function. |
| TELEMEDICINE | none: review needed | D27, D28, D09 | Keep the product capability separate. Clinical content rights are never inferred. |
| OPERATIONS | D27 | D29, D30, D31, D32, D33 | Check site, function and remit first. |
| CF_MEET_OPERATIONS | D27 | D28 | Needs an independently approved CF Meet assignment. Existing product checks stay. |
