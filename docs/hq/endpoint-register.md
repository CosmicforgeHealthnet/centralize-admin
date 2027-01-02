<!-- GENERATED FILE - DO NOT EDIT. cd services/central-admin-api && npm run hq:contract -- --write -->

# HQ endpoints and who may call them

243 operations under `/api/v1/hq`. Each is checked on the server for one complete grant that covers the action and the record. "Held by" lists the built-in rights and seeded roles; the grant's scope still decides which records. Reads answer 404 for hidden records.

## access

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /access/explain | Explain one decision without changing it | access.explain |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE |
| POST /access/appeals | Appeal a denied action | access.appeal |  |  |  | self |
| GET /access/changes | Authorized access event trail | access.review | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, SECURITY_OFFICER |

## accounts

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /accounts/{id}/sessions | Masked active sessions | session.review | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, SECURITY_OFFICER, IT_OFFICER, PEOPLE_OFFICER |
| POST /accounts/{id}/revoke | End sessions | session.revoke | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, SECURITY_OFFICER, PEOPLE_OFFICER |

## actions

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /actions | Delegable action descriptors | role.catalogue |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, SECURITY_OFFICER |

## announcements

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /announcements | Current announcements | notice.read |  |  |  | own_department, entity_wide, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE |
| POST /announcements | Schedule an announcement | notice.publish | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## appointments

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /appointments | Terms, home and acting | appointment.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, PEOPLE_OFFICER |
| POST /appointments | Appoint a member | appointment.assign | yes | when sensitive |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /appointments/{id}/end | End an appointment | appointment.end | yes | when sensitive | yes | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## audit

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /audit | Immutable audit entries | audit.read | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, SECURITY_OFFICER, AUDITOR |

## bodies

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /bodies | Governing bodies | body.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |
| POST /bodies | Constitute a governing body | body.manage | yes | always |  | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |
| POST /bodies/{id}/seats | Appoint a seat | body.manage | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |

## businesses

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /businesses | Businesses, brands and products | business.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /businesses | Register a business, brand or product | business.manage | yes | always |  | FOUNDER, INDEPENDENT_ALTERNATE |
| PATCH /businesses/{id} | Revise a registration | business.manage | yes | always | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## calendars

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /calendars | Working periods and holidays | calendar.read |  |  |  | entity_wide, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, COMPANY_SECRETARY |
| POST /calendars | Publish a calendar version | calendar.manage | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |

## changes

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /changes | Draft a corporate change | change.create |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE |
| GET /changes | Change proposals | change.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY, LEGAL_COUNSEL |
| GET /changes/{id} | Diff, impact and decisions | change.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY, LEGAL_COUNSEL |
| POST /changes/{id}/impact | Record a six-area impact assessment | change.assess |  |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, LEGAL_COUNSEL |
| POST /changes/{id}/submit | Submit an assessed change | change.submit | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /changes/{id}/apply | Apply or schedule an approved change | change.apply | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## decisions

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /decisions/pending | Decisions you may take now | decision.read |  |  |  | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, COMPANY_SECRETARY, LEGAL_COUNSEL, SECURITY_OFFICER, SECURITY_RESTORE_REVIEWER, PEOPLE_OFFICER, FINANCE_REVIEWER |

## delegations

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /delegations | List delegations | delegate.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, SECURITY_OFFICER, AUDITOR |
| POST /delegations | Delegate part of a direct grant | delegate.create | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /delegations/{id}/revoke | End a delegation | delegate.revoke | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## department-inbox

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /department-inbox | Requests received by a department | queue.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, QUEUE_SPECIALIST |
| POST /department-inbox/{id}/assign | Assign a received request | queue.assign |  |  | yes | CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER |

## department-templates

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /department-templates | Department templates | dept.catalogue |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## departments

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /departments | Visible departments | dept.read |  |  |  | own_department, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, PEOPLE_OFFICER |
| POST /departments | Propose a department | dept.create | yes | always |  | FOUNDER, INDEPENDENT_ALTERNATE |
| GET /departments/{id} | Leadership, units and plan | dept.read |  |  |  | own_department, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, PEOPLE_OFFICER |
| PATCH /departments/{id} | Edit within the mandate | dept.edit |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /departments/{id}/state | Apply a reviewed state change | dept.lifecycle | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |
| GET /departments/{id}/staff | Department directory | staff.read |  |  |  | own_department, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD, PEOPLE_OFFICER |
| GET /departments/{id}/workload | Assignments and coverage | workload.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |

## emergencies

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /emergencies | Request a short emergency term | emergency.request | yes |  |  | INCIDENT_OPERATOR |
| POST /emergencies/{id}/decide | Decide an emergency request | emergency.decide | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, SECURITY_OFFICER |
| POST /emergencies/{id}/end | End emergency access now | emergency.end | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, SECURITY_OFFICER, INCIDENT_OPERATOR |

## entities

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /entities | Companies in scope | entity.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |
| POST /entities | Propose a company | entity.create | yes | always |  | FOUNDER, INDEPENDENT_ALTERNATE |
| GET /entities/{id} | Read one company | entity.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |
| PATCH /entities/{id} | Propose a company revision | entity.edit | yes | always | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## evidence

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /evidence | Open a private upload | proof.add |  |  |  | self, assigned |
| POST /evidence/{id}/complete | Verify the upload and queue its scan | proof.add |  |  |  | self, assigned |
| GET /evidence/{id} | File status | proof.read |  |  |  | self, assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD, WORK_REVIEWER |
| POST /evidence/{id}/download | Open a one-use download | proof.read |  |  |  | self, assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD, WORK_REVIEWER |
| GET /evidence/{id}/content | Redeem a one-use download | proof.read |  |  |  | self, assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD, WORK_REVIEWER |

## exceptions

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /exceptions | Open operational issues | exception.read |  |  |  | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, INCIDENT_OPERATOR, PLATFORM_OPERATOR, AUDITOR |
| GET /exceptions/{id} | Issue and timeline | exception.read |  |  |  | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, INCIDENT_OPERATOR, PLATFORM_OPERATOR, AUDITOR |
| POST /exceptions/{id}/events | Acknowledge, assign, escalate or resolve | exception.manage |  |  | yes | assigned, PLATFORM_OPERATOR |

## executions

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /executions/{id} | Read an execution | execution.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, PLATFORM_OPERATOR |
| POST /executions/{id}/readback | Read the owner's result | execution.check | yes |  | yes | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, PLATFORM_OPERATOR |
| POST /executions/{id}/retry | Retry only after proven non-execution | execution.retry | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /executions/{id}/correct | Open a linked correction | execution.correct | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## exports

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /exports | Request a restricted export | export.create | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER |
| GET /exports/{id} | Export status and one-use result | export.read | yes |  |  | self |

## grants

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /grants | List redacted rights | grant.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, SECURITY_OFFICER, AUDITOR |
| POST /grants | Assign a role template | grant.assign | yes | when sensitive |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /grants/{id}/revoke | Revoke a grant and its dependants | grant.revoke | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## history

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /history | Effective versions of one item | history.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, COMPANY_SECRETARY, AUDITOR |

## holds

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /holds | Active and released holds | hold.read | yes |  |  | COMPANY_SECRETARY, LEGAL_COUNSEL, AUDITOR |
| POST /holds | Protect an item and its descendants | hold.issue | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY, LEGAL_COUNSEL |
| POST /holds/{id}/release | Release this hold only | hold.release | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, LEGAL_COUNSEL |

## it

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /it/catalogue | Approved software, devices and access | it.catalogue |  |  |  | entity_wide, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, IT_OFFICER |
| POST /it/catalogue | Publish a catalogue revision | it.catalogue.manage | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, IT_OFFICER |
| POST /it/tickets | Ask IT for help | it.open |  |  |  | self |
| GET /it/tickets | Your own or assigned tickets | it.read |  |  |  | self, assigned, IT_OFFICER |
| GET /it/tickets/{id} | Ticket timeline | it.read |  |  |  | self, assigned, IT_OFFICER |
| POST /it/tickets/{id}/events | Move a ticket on | it.handle |  |  | yes | self, assigned, IT_OFFICER |
| POST /it/devices | Register a device | device.register |  |  |  | IT_OFFICER |
| GET /it/devices | Custody register | device.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, IT_OFFICER |
| POST /it/devices/{id}/custody | Record custody | device.transfer | yes |  | yes | self, IT_OFFICER |
| POST /it/recovery | Recover a verified person's access | recovery.open | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, IT_OFFICER |
| GET /it/metrics | Service desk measures | it.report |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, IT_OFFICER |

## jobs

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /jobs | Background work status | job.read | yes |  |  | PLATFORM_OPERATOR |
| POST /jobs/{id}/retry | Retry a stopped job | job.retry | yes |  |  | PLATFORM_OPERATOR |

## legal

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /legal/matters | Open a legal matter | legal.intake |  |  |  | CHIEF_OFFICER, HEAD_OF_DEPARTMENT, LEGAL_COUNSEL |
| GET /legal/matters | Your assigned matters | legal.read |  |  |  | self, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, LEGAL_COUNSEL |
| GET /legal/matters/{id} | Authorized chronology | legal.read | yes |  |  | self, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, LEGAL_COUNSEL |
| POST /legal/matters/{id}/events | Record negotiation, advice or a decision | legal.manage | yes |  | yes | LEGAL_COUNSEL |
| POST /legal/matters/{id}/clearance | Clear or return exact terms | legal.decide | yes |  | yes | LEGAL_COUNSEL |
| GET /legal/clauses | Approved wording | clause.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY, LEGAL_COUNSEL |
| POST /legal/clauses | Publish an approved clause version | clause.manage | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, LEGAL_COUNSEL |

## mandates

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /mandates | Authority schedule | mandate.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, FINANCE_REVIEWER |
| POST /mandates | Record a resolved mandate | mandate.manage | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /mandates/{id}/end | End a mandate | mandate.manage | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## me

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /me/access | Your own rights, origin and expiry | self.access |  |  |  | self |
| GET /me/contexts | Companies and assignments you can select | self.context |  |  |  | self |
| GET /me/home | Your day at a glance | self.home |  |  |  | self |
| GET /me/capabilities | What you can do here | self.context |  |  |  | self |
| GET /me/profile | Your own profile | self.profile |  |  |  | self |
| GET /me/leave | Your leave | self.leave |  |  |  | self |
| GET /me/attendance | Your attendance | self.attendance |  |  |  | self |
| GET /me/documents | Your documents | self.document |  |  |  | self |
| GET /me/pay-history | Your pay, with verified state | self.pay | yes |  |  | self |
| GET /me/services | Services open to you | self.home |  |  |  | self |
| GET /me/calendar | Your calendar | self.calendar |  |  |  | self |
| GET /me/views | Your saved filters | self.view |  |  |  | self |
| POST /me/views | Save a filter | self.view |  |  |  | self |
| DELETE /me/views/{id} | Remove your filter | self.view |  |  |  | self |
| PUT /me/follows/{type}/{id} | Follow or stop following | self.follow |  |  |  | self |
| PUT /me/preferences | Language, zone and channels | self.preferences |  |  |  | self |
| GET /me/inbox | Your notices | self.inbox |  |  |  | self |
| POST /me/inbox/{id}/ack | Acknowledge a notice | self.inbox |  |  |  | self |

## meetings

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /meetings | Meetings of one body | meeting.read |  |  |  | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |
| POST /meetings | Schedule a meeting | meeting.manage |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |
| POST /meetings/{id}/open | Open and freeze seats | meeting.manage | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |
| POST /meetings/{id}/motions | Table a motion | motion.manage |  |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |
| POST /meetings/{id}/close | Close with minutes | meeting.manage | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |

## memberships

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /memberships | Admit an account holder | member.join | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, PEOPLE_OFFICER |
| GET /memberships/{id} | Term and setup readiness | member.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, PEOPLE_OFFICER |
| POST /memberships/{id}/activate | Activate after verified setup | member.activate | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, PEOPLE_OFFICER |
| POST /memberships/{id}/suspend | Suspend access now | member.suspend | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, SECURITY_OFFICER, PEOPLE_OFFICER |
| POST /memberships/{id}/restore | Restore after review | member.restore | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, PEOPLE_OFFICER |

## migration-runs

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /migration-runs/{id} | Reconciliation evidence | migration.read | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, PLATFORM_OPERATOR |

## motions

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /motions/{id} | Read a motion | motion.read |  |  |  | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |
| POST /motions/{id}/votes | Cast your own ballot | motion.vote | yes |  | yes | assigned |
| POST /motions/{id}/decide | Record the calculated outcome | motion.decide | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |

## moves

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /moves | Transfer a member | appointment.move | yes | when sensitive |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER |

## obligations

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /obligations | Filing, permit, insurance and contract dates | obligation.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY, LEGAL_COUNSEL |
| POST /obligations | Track an obligation | obligation.manage |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |
| POST /obligations/{id}/events | Record an obligation event | obligation.manage |  |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |

## offboarding

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /offboarding | Schedule or start an exit | exit.start | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, PEOPLE_OFFICER |
| GET /offboarding/{id} | Exit steps and retained records | exit.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, PEOPLE_OFFICER |
| POST /offboarding/{id}/handover | Reassign remaining work | exit.transfer | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, PEOPLE_OFFICER |
| POST /offboarding/{id}/retry | Retry a failed step | exit.manage | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, PEOPLE_OFFICER |
| POST /offboarding/{id}/complete | Close after every control | exit.close | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, PEOPLE_OFFICER |

## offices

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /offices | Positions and vacancies | office.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, PEOPLE_OFFICER |
| POST /offices | Create a position | office.manage |  | when sensitive |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| PATCH /offices/{id} | Revise a position | office.manage | yes | when sensitive | yes | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## operations

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /operations/{id} | Read a background operation | operation.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, PLATFORM_OPERATOR |

## org

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /org/tree | Visible organization subtree | org.read |  |  |  | own_department, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, PEOPLE_OFFICER |

## ownerships

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /ownerships | Recorded interests | ownership.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |
| POST /ownerships | Propose an interest change | ownership.change | yes | always |  | FOUNDER, INDEPENDENT_ALTERNATE |

## people

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /people/{id}/assignments | One person's roles and projects | appointment.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, PEOPLE_OFFICER |

## plans

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /plans | Plan revisions | plan.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, FINANCE_REVIEWER |
| POST /plans | Draft a department plan | plan.manage |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /plans/{id}/submit | Send a plan for review | plan.submit |  |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## policies

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /policies | List approval policies | policy.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /policies | Draft an approval policy | policy.design | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /policies/{id}/simulate | Preview routing without any effect | policy.preview | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /policies/{id}/publish | Publish a reviewed policy | policy.publish | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /policies/{id}/retire | Retire a policy for new cases | policy.retire | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## queues

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /queues | Open decisions, exceptions and deadlines | queue.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, QUEUE_SPECIALIST |

## readiness

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /readiness | Dependency states | health.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, INCIDENT_OPERATOR, PLATFORM_OPERATOR |

## records

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /records | Restricted record metadata | record.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, COMPANY_SECRETARY, LEGAL_COUNSEL |
| POST /records | Draft a record | record.create |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, COMPANY_SECRETARY, LEGAL_COUNSEL |
| GET /records/{id} | Versions and decision links | record.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, COMPANY_SECRETARY, LEGAL_COUNSEL |
| POST /records/{id}/versions | Add an immutable revision | record.edit |  |  | yes | self, FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, COMPANY_SECRETARY, LEGAL_COUNSEL |
| POST /records/{id}/submit | Send for owner and Legal review | record.submit |  |  | yes | self, FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, COMPANY_SECRETARY, LEGAL_COUNSEL |
| POST /records/{id}/sign | Bind a verified signature | record.sign | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY, LEGAL_COUNSEL |
| POST /records/{id}/archive | Archive with retention | record.archive | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |

## reporting-lines

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /reporting-lines | Add a reporting line | line.manage | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /reporting-lines/{id}/end | End a reporting line | line.manage | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## request-types

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /request-types | List request templates and readiness | type.read |  |  |  | entity_wide, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE |
| GET /request-types/{id} | Read one request template | type.read |  |  |  | entity_wide, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE |
| POST /request-types | Draft a request template | type.design | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /request-types/{id}/publish | Publish a reviewed template | type.publish | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## requests

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /requests | Draft a request | request.create |  |  |  | self |
| GET /requests | List visible requests | request.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| GET /requests/{id} | Read one request | request.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| PATCH /requests/{id} | Edit your own draft | request.edit |  |  | yes | self |
| POST /requests/{id}/submit | Freeze and route a request | request.submit |  |  | yes | self |
| POST /requests/{id}/revise | Start a new revision | request.revise |  |  | yes | self |
| POST /requests/{id}/withdraw | Withdraw before a final decision | request.withdraw |  |  | yes | self |
| POST /requests/{id}/cancel | Cancel eligible pending work | request.cancel |  |  | yes | self, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /requests/{id}/appeal | Appeal a rejection independently | request.appeal |  |  | yes | self |
| GET /requests/{id}/timeline | Read the request timeline | request.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /requests/{id}/close | Close after every outcome is proven | request.close |  |  | yes | self |
| POST /requests/{id}/reopen | Open a linked follow-up | request.reopen |  |  | yes | self |
| POST /requests/{id}/execute | Apply the approved version once | execution.start | yes |  | yes | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## reviews

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /reviews | Due access reviews | review.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, SECURITY_OFFICER, AUDITOR |
| POST /reviews/{id}/decide | Decide a privilege review | review.decide | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, SECURITY_OFFICER |

## roles

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /roles | List role templates | role.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, SECURITY_OFFICER, AUDITOR |
| POST /roles | Draft a role | role.design | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /roles/{id}/versions | Draft a new immutable version | role.design | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /roles/{id}/publish | Publish a reviewed role version | role.publish | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## schedules

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /schedules | Recurring work | schedule.read |  |  |  | self, assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |
| POST /schedules | Create recurring work | schedule.manage |  |  |  | CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER |
| POST /schedules/{id}/state | Pause, resume or end | schedule.manage |  |  | yes | CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER |

## search

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /search | Search what you can see | search.use |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE |

## seats

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /seats/{id}/end | End a seat | body.manage | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, COMPANY_SECRETARY |

## secretariat

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /secretariat/register | Statutory register | secretariat.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |
| POST /secretariat/filings | Assign a filing | filing.manage | yes |  |  | COMPANY_SECRETARY |
| POST /secretariat/filings/{id}/receipt | Record submission or the registry result | filing.manage | yes |  | yes | COMPANY_SECRETARY |
| GET /secretariat/metrics | Secretariat workload | secretariat.report |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, COMPANY_SECRETARY |

## security

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /security/signals | Redacted sign-in and authority signals | security.read | yes |  |  | INDEPENDENT_ALTERNATE, SECURITY_OFFICER, SECURITY_RESTORE_REVIEWER |
| GET /security/conflicts | Incompatible roles and expired authority | security.review | yes |  |  | INDEPENDENT_ALTERNATE, SECURITY_OFFICER, SECURITY_RESTORE_REVIEWER |
| POST /security/cases | Open a restricted exposure review | security.intake | yes |  |  | SECURITY_OFFICER |
| GET /security/cases/{id} | Evidence, containment and follow-up | security.read | yes |  |  | INDEPENDENT_ALTERNATE, SECURITY_OFFICER, SECURITY_RESTORE_REVIEWER |
| POST /security/cases/{id}/contain | Apply a bounded restriction | security.contain | yes |  | yes | INDEPENDENT_ALTERNATE, SECURITY_OFFICER |
| POST /security/cases/{id}/review | Record an independent retest or close | security.review | yes |  | yes | INDEPENDENT_ALTERNATE, SECURITY_OFFICER, SECURITY_RESTORE_REVIEWER |
| POST /security/cases/{id}/restore | Restore after independent review | security.restore | yes |  | yes | INDEPENDENT_ALTERNATE, SECURITY_RESTORE_REVIEWER |
| GET /security/metrics | Time to detect, contain, review and restore | security.report | yes |  |  | SECURITY_OFFICER |

## service-identities

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /service-identities | List service identities | service.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, SECURITY_OFFICER, IT_OFFICER |
| POST /service-identities | Register a service identity | service.manage | yes | always |  | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /service-identities/{id}/rotate | Change the credential reference | service.manage | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /service-identities/{id}/disable | Disable a service identity | service.manage | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## services

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /services | Published services | offer.read |  |  |  | entity_wide, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, QUEUE_SPECIALIST |
| POST /services | Draft a service | offer.manage |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /services/{id}/publish | Publish a reviewed service | offer.publish | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## settings

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /settings | Effective settings | settings.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, PLATFORM_OPERATOR |
| POST /settings | Draft a setting change | settings.edit | yes |  |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /settings/{id}/publish | Publish a reviewed setting | settings.publish | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |
| POST /settings/{id}/restore | Restore an earlier value as a new version | settings.publish | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## shares

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /shares | Request a limited share | share.request |  | always |  | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| GET /shares | Visible shares | share.read |  |  |  | self, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /shares/{id}/revoke | Withdraw a share now | share.revoke |  |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## sites

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /sites | Site hierarchy | site.read |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, IT_OFFICER |
| POST /sites | Draft a site | site.manage |  |  |  | FOUNDER, INDEPENDENT_ALTERNATE |
| PATCH /sites/{id} | Revise a site | site.manage |  |  | yes | FOUNDER, INDEPENDENT_ALTERNATE |

## steps

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| POST /steps/{id}/claim | Claim a decision exclusively | decision.claim |  |  | yes | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, COMPANY_SECRETARY, LEGAL_COUNSEL, SECURITY_OFFICER, SECURITY_RESTORE_REVIEWER, PEOPLE_OFFICER, FINANCE_REVIEWER |
| POST /steps/{id}/decide | Record one final vote | decision.vote | yes |  | yes | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, COMPANY_SECRETARY, LEGAL_COUNSEL, SECURITY_OFFICER, SECURITY_RESTORE_REVIEWER, PEOPLE_OFFICER, FINANCE_REVIEWER |
| POST /steps/{id}/reassign | Route a pending decision to an alternate | decision.route | yes |  | yes | FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, COMPANY_SECRETARY, LEGAL_COUNSEL, SECURITY_OFFICER, SECURITY_RESTORE_REVIEWER, PEOPLE_OFFICER, FINANCE_REVIEWER |
| POST /steps/{id}/escalate | Escalate to the next eligible reviewer | decision.escalate |  |  | yes | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, COMPANY_SECRETARY, LEGAL_COUNSEL, SECURITY_OFFICER, SECURITY_RESTORE_REVIEWER, PEOPLE_OFFICER, FINANCE_REVIEWER |

## units

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /units | Units of a department | unit.read |  |  |  | own_department, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |
| POST /units | Create a unit | unit.manage |  |  |  | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| PATCH /units/{id} | Revise a unit | unit.manage |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |
| POST /units/{id}/state | Pause, resume or retire a unit | unit.manage | yes |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT |

## work

| Operation | Purpose | Action | Two-factor | Independent review | If-Match | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| GET /work | Scoped work queue | work.read |  |  |  | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD, WORK_REVIEWER |
| POST /work | Assign work | work.create |  |  |  | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |
| GET /work/{id} | Read one item | work.read |  |  |  | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD, WORK_REVIEWER |
| PATCH /work/{id} | Revise open work | work.edit |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |
| POST /work/{id}/assign | Reassign work | work.assign |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |
| POST /work/{id}/respond | Accept or return an assignment | work.respond |  |  | yes | assigned |
| POST /work/{id}/start | Start accepted work | work.perform |  |  | yes | assigned |
| POST /work/{id}/submit | Submit for review | work.perform |  |  | yes | assigned |
| POST /work/{id}/review | Accept or return a submission | work.review |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD, WORK_REVIEWER |
| POST /work/{id}/reopen | Start another cycle | work.reopen |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER |
| POST /work/{id}/cancel | Cancel open work | work.cancel |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER |
| GET /work/{id}/history | Assignment and decision timeline | work.read |  |  |  | assigned, FOUNDER, INDEPENDENT_ALTERNATE, GROUP_EXECUTIVE, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD, WORK_REVIEWER |
| POST /work/{id}/children | Create child work | work.create |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |
| POST /work/{id}/dependencies | Add a dependency | work.edit |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |
| DELETE /work/{id}/dependencies/{edgeId} | Remove a dependency | work.edit |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |
| POST /work/{id}/checklist | Add a checklist item | work.edit |  |  | yes | FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD |
| PATCH /work/{id}/checklist/{itemId} | Tick or untick an item | work.perform |  |  | yes | assigned |
| POST /work/{id}/comments | Add an immutable comment | work.comment |  |  |  | assigned, FOUNDER, CHIEF_OFFICER, HEAD_OF_DEPARTMENT, UNIT_MANAGER, UNIT_LEAD, WORK_REVIEWER |
| POST /work/{id}/time | Record your time | work.time |  |  |  | assigned |
