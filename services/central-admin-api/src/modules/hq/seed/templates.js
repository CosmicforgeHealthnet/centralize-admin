"use strict";

// The 40 approved department templates. Suggestions for the setup wizard only:
// a template appoints nobody, grants nothing and activates no later-phase tool.
// [code, division, name, lead, reporting office, phase, units, roles, legacy]

const ROWS = [
  ["D01", "EXECUTIVE", "Executive Office", "Chief of Staff", "Group CEO", "P02", ["Executive Support", "Briefings"], ["Executive assistant", "Briefing analyst", "Directive coordinator"], []],
  ["D02", "EXECUTIVE", "Corporate Strategy and Business Development", "Strategy Director", "Strategy executive", "P02", ["Strategy Research", "Business Development"], ["Researcher", "Venture analyst", "Business development lead"], []],
  ["D03", "EXECUTIVE", "Enterprise Project Management Office", "PMO Director", "COO", "P02", ["Portfolio Office", "Project Delivery"], ["Portfolio analyst", "Program manager", "Project manager", "Project controller"], []],
  ["D04", "PRODUCT", "Product Management", "Product Director", "Chief Product Officer", "P02", ["Product Management", "Product Operations"], ["Product manager", "Product analyst", "Product operations lead"], []],
  ["D05", "PRODUCT", "Product Design and User Experience", "Head of Design", "Chief Product Officer", "P02", ["User Research", "Product Design"], ["Researcher", "Product designer", "Accessibility reviewer"], []],
  ["D06", "PRODUCT", "Research, Innovation and New Ventures", "Innovation Director", "Chief Product Officer", "P02", ["Venture Studio", "Experiments"], ["Venture lead", "Researcher", "Experiment owner"], []],
  ["D07", "TECHNOLOGY", "Software Engineering", "Engineering Director", "CTO", "P02", ["Engineering Delivery", "Code Review"], ["Engineering manager", "Technical lead", "Developer", "Reviewer"], ["DEVELOPMENT"]],
  ["D08", "TECHNOLOGY", "Enterprise Architecture and Integration", "Chief Architect", "CTO", "P02", ["Architecture Standards", "Integration"], ["Domain architect", "Integration owner", "Standards reviewer"], []],
  ["D09", "TECHNOLOGY", "Cloud Infrastructure, DevOps and Reliability", "Reliability lead", "CTO", "P05", ["Platform Operations", "Incident Response"], ["Service owner", "Infrastructure operator", "Incident commander"], []],
  ["D10", "TECHNOLOGY", "Quality Assurance and Release Management", "Quality Director", "CTO", "P02", ["Testing", "Release Management"], ["Test lead", "Quality analyst", "Release manager"], []],
  ["D11", "TECHNOLOGY", "Internal IT and Employee Technology", "IT service lead", "CTO", "P01", ["Service Desk", "Devices and Workplace"], ["Service desk analyst", "Workplace technician", "Device custodian"], []],
  ["D12", "DATA_AI", "Artificial Intelligence and Machine Learning", "Head of AI", "Strategy, Data and AI executive", "P05", ["Model Evaluation", "AI Operations"], ["Model owner", "Evaluation specialist", "AI operations lead"], []],
  ["D13", "DATA_AI", "Data Engineering and Governance", "Data Governance lead", "Strategy, Data and AI executive", "P05", ["Data Engineering", "Data Stewardship"], ["Data engineer", "Steward", "Quality analyst"], []],
  ["D14", "DATA_AI", "Business Intelligence and Performance Analytics", "BI Director", "Strategy, Data and AI executive", "P05", ["Reporting", "Performance Analysis"], ["Reporting analyst", "Metric steward", "Performance analyst"], []],
  ["D15", "FINANCE", "Finance and Accounting", "Financial Controller", "CFO", "P03", ["Receivables", "Payables", "Close and Reporting"], ["Accountant", "Receivables officer", "Payables officer", "Close reviewer"], ["FINANCE"]],
  ["D16", "FINANCE", "Treasury and Corporate Payments", "Treasury Director", "CFO", "P03", ["Cash Planning", "Payment Preparation", "Settlement Review"], ["Cash planner", "Payment preparer", "Signatory", "Settlement analyst"], []],
  ["D17", "FINANCE", "Financial Planning, Budgeting and Investment", "Planning Director", "CFO", "P03", ["Budgeting", "Investment Analysis"], ["Budget analyst", "Investment analyst", "Business finance partner"], []],
  ["D18", "FINANCE", "Taxation and Statutory Finance", "Tax lead", "CFO", "P03", ["Tax Filing", "Remittance Review"], ["Tax analyst", "Filing coordinator", "Remittance reviewer"], []],
  ["D19", "PEOPLE", "HR and Employee Administration", "HR Director", "Chief People Officer", "P02", ["HR Partners", "Employee Services", "Employee Relations"], ["HR partner", "Employee services officer", "Employee relations lead"], ["HR"]],
  ["D20", "PEOPLE", "Talent Acquisition and Workforce Planning", "Recruitment lead", "Chief People Officer", "P02", ["Recruitment", "Workforce Planning", "Onboarding"], ["Recruiter", "Workforce planner", "Interviewer", "Onboarding coordinator"], []],
  ["D21", "PEOPLE", "Compensation, Benefits and Payroll", "Payroll lead", "Chief People Officer", "P03", ["Payroll", "Benefits"], ["Compensation analyst", "Payroll officer", "Benefits coordinator"], []],
  ["D22", "PEOPLE", "Learning, Development and Performance", "Learning lead", "Chief People Officer", "P02", ["Training", "Performance"], ["Training coordinator", "Coach", "Performance reviewer"], []],
  ["D23", "COMMERCIAL", "Marketing and Growth", "CMO", "Group CEO (or HoD → CMO)", "P04", ["Campaigns", "Email Marketing", "Growth Analysis", "Media Buying", "Referrals"], ["Campaign manager", "Email lead", "Growth analyst", "Media buyer", "Referral coordinator"], ["MARKETING", "SOCIAL_MEDIA"]],
  ["D24", "COMMERCIAL", "Brand, Creative and Corporate Communications", "Brand Director", "CMO", "P04", ["Creative", "Corporate Communications"], ["Creative producer", "Designer", "Communications officer", "Spokesperson"], []],
  ["D25", "COMMERCIAL", "Sales and Revenue Operations", "Sales Director", "Chief Commercial Officer", "P04", ["Accounts", "Sales Operations"], ["Account executive", "Sales operations analyst", "Deal desk officer"], []],
  ["D26", "COMMERCIAL", "Partnerships and Merchant Development", "Partnerships Director", "Chief Commercial Officer", "P04", ["Merchant Acquisition", "Partner Management"], ["Merchant acquisition officer", "Onboarding specialist", "Partner manager"], []],
  ["D27", "OPERATIONS", "Corporate Operations", "Operations Director", "COO", "P04", ["Shifts", "Dispatch", "Quality"], ["Shift manager", "Dispatcher", "Work order coordinator", "Quality supervisor"], ["OPERATIONS", "CF_MEET_OPERATIONS"]],
  ["D28", "OPERATIONS", "Customer Experience and Support", "Customer Experience lead", "COO", "P04", ["Support Queues", "Escalations", "Complaints"], ["Support agent", "Escalation lead", "Complaints officer", "Service quality reviewer"], ["CUSTOMER_CARE"]],
  ["D29", "OPERATIONS", "Procurement and Supplier Management", "Procurement lead", "COO", "P04", ["Sourcing", "Supplier Review", "Contracts"], ["Buyer", "Sourcing specialist", "Supplier reviewer", "Contract coordinator"], []],
  ["D30", "OPERATIONS", "Inventory, Warehousing and Supply Chain", "Supply chain lead", "COO", "P04", ["Warehousing", "Stock Control", "Distribution"], ["Warehouse supervisor", "Receiver", "Stock controller", "Distribution planner"], []],
  ["D31", "OPERATIONS", "Facilities, Assets and Maintenance", "Facilities lead", "COO", "P04", ["Sites", "Assets", "Maintenance"], ["Site manager", "Asset controller", "Maintenance planner"], []],
  ["D32", "OPERATIONS", "Fleet, Transport and Field Operations", "Fleet lead", "COO", "P04", ["Fleet", "Field Operations"], ["Fleet supervisor", "Route planner", "Dispatcher", "Field officer"], []],
  ["D33", "OPERATIONS", "Regional and Branch Operations", "Regional director", "COO", "P04", ["Country Operations", "Branches"], ["Country manager", "Branch manager", "Branch coordinator"], []],
  ["D34", "LEGAL", "Legal Affairs", "Legal Director", "Chief Legal Officer", "P01", ["Counsel", "Contracts", "Disputes"], ["Counsel", "Contract manager", "Dispute officer"], []],
  ["D35", "LEGAL", "Corporate Administration, Secretariat and Records", "Company Secretary", "Legal and the governing body", "P01", ["Board Support", "Records"], ["Board coordinator", "Records manager", "Document controller"], []],
  ["D36", "RISK", "Enterprise Risk and Regulatory Compliance", "Risk and Compliance lead", "Risk and Compliance executive", "P05", ["Risk", "Compliance"], ["Risk officer", "Compliance analyst", "Control owner liaison"], []],
  ["D37", "RISK", "Verification, Fraud Prevention, Trust and Safety", "Trust and Safety lead", "Risk and Compliance executive", "P04", ["Verification Review", "Fraud Analysis", "Appeals"], ["Verification reviewer", "Fraud analyst", "Appeals officer"], ["VERIFICATION"]],
  ["D38", "SECURITY", "Information Security and Cybersecurity", "Security Director", "Chief Information Security Officer", "P01", ["Access Review", "Security Monitoring", "Incident Response"], ["Access reviewer", "Security analyst", "Incident responder"], []],
  ["D39", "SECURITY", "Physical Security, Health and Workplace Safety", "Workplace safety lead", "COO", "P04", ["Site Security", "Workplace Safety"], ["Site security supervisor", "Safety officer", "Emergency coordinator"], []],
  ["D40", "SECURITY", "Internal Audit and Corporate Investigations", "Chief Audit Executive", "Audit and Risk Committee", "P05", ["Audit", "Investigations"], ["Audit manager", "Investigator", "Evidence custodian", "Independent reviewer"], []],
];

const TEMPLATES = ROWS.map(([code, divisionCode, name, leadTitle, executiveOffice, toolPhase, unitSuggestions, roleSuggestions, legacyValues]) => Object.freeze({ code, divisionCode, name, leadTitle, executiveOffice, toolPhase, unitSuggestions, roleSuggestions, legacyValues }));

// All 13 legacy Department enum values. `suggest` is a review candidate, never
// an assignment; a null suggestion means the duties must be read by a person.
const LEGACY = {
  FINANCE: { suggest: "D15", alternatives: ["D16", "D17", "D18", "D21"], note: "Separate treasury, planning, tax and payroll by verified duties. Signing powers are never inferred." },
  DEVELOPMENT: { suggest: "D07", alternatives: ["D08", "D09", "D10", "D11"], note: "Architecture, reliability, quality and IT need relevant evidence." },
  CUSTOMER_CARE: { suggest: "D28", alternatives: [], note: "Name the exact queues. No unrelated customer or product access." },
  MARKETING: { suggest: "D23", alternatives: ["D24"], note: "Keep only authorized brands and channels. Brand needs its own mandate." },
  SOCIAL_MEDIA: { suggest: "D23", alternatives: ["D24"], note: "Social unit or publishing responsibility after review. Sender and channel limits stay." },
  EXECUTIVE: { suggest: null, alternatives: ["D01"], note: "Review the named office and legal entity. Never an automatic Founder assignment." },
  MANAGEMENT: { suggest: null, alternatives: [], note: "Map from actual duties and an effective appointment. Ambiguous records stay in review." },
  HR: { suggest: "D19", alternatives: ["D20", "D21", "D22"], note: "Recruiting, payroll and learning need distinct duties and field access." },
  VERIFICATION: { suggest: "D37", alternatives: [], note: "Confirm product, case family, market, tenant and reviewer scope separately." },
  RTC: { suggest: null, alternatives: ["D27", "D28", "D09"], note: "Keep the product capability separate. Map to the actual function." },
  TELEMEDICINE: { suggest: null, alternatives: ["D27", "D28", "D09"], note: "Keep the product capability separate. Clinical content rights are never inferred." },
  OPERATIONS: { suggest: "D27", alternatives: ["D29", "D30", "D31", "D32", "D33"], note: "Check site, function and remit first." },
  CF_MEET_OPERATIONS: { suggest: "D27", alternatives: ["D28"], note: "Needs an independently approved CF Meet assignment. Existing product checks stay." },
};

module.exports = { TEMPLATES, LEGACY };
