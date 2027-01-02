<!-- GENERATED FILE - DO NOT EDIT. cd services/central-admin-api && npm run hq:contract -- --write -->

# HQ roles and permissions

A role says what may be done. The grant says where: company, department, unit or one record, with an expiry. One grant must cover the whole request; two grants are never combined. A missing value never means "all". A denial always wins.

## Rights without a role

These come with an active membership and end with it.

| Right | Limit | Actions |
| --- | --- | --- |
| self | Own records | self.context, self.home, self.profile, self.leave, self.attendance, self.document, self.pay, self.access, self.calendar, self.view, self.follow, self.inbox, self.preferences, proof.add, proof.read, it.handle, device.transfer, request.read, request.edit, request.submit, request.withdraw, request.cancel, request.close, request.create, request.revise, request.appeal, request.reopen, share.read, operation.read, access.explain, access.appeal, delegate.read, it.read, it.open, device.read, schedule.read, search.use, export.read, execution.read, execution.start, execution.check, appointment.read, record.read, record.edit, record.submit, obligation.read, legal.read |
| assigned | Records assigned to the person | work.read, work.respond, work.perform, work.comment, work.time, proof.read, proof.add, decision.read, decision.claim, decision.vote, decision.escalate, meeting.read, motion.read, motion.vote, schedule.read, it.read, it.handle, exception.read, exception.manage |
| own_department |  | dept.read, unit.read, staff.read, org.read, notice.read |
| entity_wide |  | notice.read, offer.read, type.read, it.catalogue, calendar.read |

## Seeded roles

"Reserved" roles come only from the recorded bootstrap or a controlled change. No tier, email address or account age ever gives one.

| Role | Name | Scope | Assigned | Actions |
| --- | --- | --- | --- | --- |
| FOUNDER | Founder | GROUP | RESERVED | access.explain, access.review, appointment.assign, appointment.end, appointment.move, appointment.read, audit.read, body.manage, body.read, business.manage, business.read, calendar.manage, calendar.read, change.apply, change.assess, change.create, change.read, change.submit, clause.manage, clause.read, decision.claim, decision.escalate, decision.read, decision.route, decision.vote, delegate.create, delegate.read, delegate.revoke, dept.catalogue, dept.create, dept.edit, dept.lifecycle, dept.read, device.read, emergency.decide, emergency.end, entity.create, entity.edit, entity.read, exception.read, execution.check, execution.correct, execution.read, execution.retry, execution.start, exit.close, exit.manage, exit.read, exit.start, exit.transfer, export.create, grant.assign, grant.read, grant.revoke, health.read, history.read, hold.issue, hold.release, it.catalogue, it.catalogue.manage, it.report, line.manage, mandate.manage, mandate.read, meeting.manage, meeting.read, member.activate, member.join, member.read, member.restore, member.suspend, migration.read, motion.decide, motion.manage, motion.read, notice.publish, notice.read, obligation.manage, obligation.read, offer.manage, offer.publish, offer.read, office.manage, office.read, operation.read, org.read, ownership.change, ownership.read, plan.manage, plan.read, plan.submit, policy.design, policy.preview, policy.publish, policy.read, policy.retire, proof.read, queue.read, record.archive, record.create, record.edit, record.read, record.sign, record.submit, recovery.open, request.read, review.decide, review.read, role.catalogue, role.design, role.publish, role.read, schedule.read, search.use, secretariat.read, secretariat.report, service.manage, service.read, session.review, session.revoke, settings.edit, settings.publish, settings.read, share.read, share.request, share.revoke, site.manage, site.read, staff.read, type.design, type.publish, type.read, unit.manage, unit.read, work.assign, work.cancel, work.comment, work.create, work.edit, work.read, work.reopen, work.review, workload.read |
| INDEPENDENT_ALTERNATE | Independent alternate | GROUP | RESERVED | access.explain, access.review, appointment.assign, appointment.end, appointment.move, appointment.read, audit.read, body.manage, body.read, business.manage, business.read, calendar.manage, calendar.read, change.apply, change.assess, change.create, change.read, change.submit, clause.manage, clause.read, decision.claim, decision.escalate, decision.read, decision.route, decision.vote, delegate.create, delegate.read, delegate.revoke, dept.catalogue, dept.create, dept.lifecycle, dept.read, device.read, emergency.decide, emergency.end, entity.create, entity.edit, entity.read, exception.read, execution.check, execution.correct, execution.read, execution.retry, execution.start, exit.close, exit.manage, exit.read, exit.start, exit.transfer, export.create, grant.assign, grant.read, grant.revoke, health.read, history.read, hold.issue, hold.release, it.catalogue, it.catalogue.manage, it.report, line.manage, mandate.manage, mandate.read, meeting.manage, meeting.read, member.activate, member.join, member.read, member.restore, member.suspend, migration.read, motion.decide, motion.manage, motion.read, notice.publish, notice.read, obligation.manage, obligation.read, offer.manage, offer.publish, offer.read, office.manage, office.read, operation.read, org.read, ownership.change, ownership.read, plan.manage, plan.read, plan.submit, policy.design, policy.preview, policy.publish, policy.read, policy.retire, proof.read, queue.read, record.archive, record.create, record.edit, record.read, record.sign, record.submit, recovery.open, request.read, review.decide, review.read, role.catalogue, role.design, role.publish, role.read, schedule.read, search.use, secretariat.read, secretariat.report, security.contain, security.read, security.restore, security.review, service.manage, service.read, session.review, session.revoke, settings.edit, settings.publish, settings.read, share.read, share.request, share.revoke, site.manage, site.read, staff.read, type.design, type.publish, type.read, unit.read, work.read, workload.read |
| GROUP_EXECUTIVE | Group executive | GROUP | CONTROLLED | access.explain, appointment.read, body.read, business.read, calendar.read, change.create, change.read, clause.read, decision.claim, decision.escalate, decision.read, decision.route, decision.vote, delegate.read, dept.catalogue, dept.read, device.read, entity.read, exception.read, execution.check, execution.correct, execution.read, execution.retry, execution.start, exit.read, grant.read, health.read, history.read, it.catalogue, it.report, mandate.read, meeting.read, member.read, motion.read, notice.read, obligation.manage, obligation.read, offer.read, office.read, operation.read, org.read, ownership.read, plan.read, policy.read, proof.read, queue.read, record.read, request.read, review.read, role.catalogue, role.read, schedule.read, search.use, secretariat.read, secretariat.report, service.read, settings.read, share.read, site.read, staff.read, type.read, unit.read, work.read, workload.read |
| CHIEF_OFFICER | Chief officer | DEPARTMENT | CONTROLLED | appointment.assign, appointment.end, appointment.move, appointment.read, business.read, calendar.read, decision.claim, decision.escalate, decision.read, decision.route, decision.vote, delegate.create, delegate.read, delegate.revoke, dept.catalogue, dept.edit, dept.read, exception.read, execution.check, execution.correct, execution.read, execution.retry, execution.start, exit.read, export.create, grant.assign, grant.read, grant.revoke, history.read, legal.intake, legal.read, line.manage, member.read, notice.publish, offer.manage, offer.publish, offer.read, office.manage, office.read, operation.read, org.read, plan.manage, plan.read, plan.submit, policy.read, proof.read, queue.assign, queue.read, record.create, record.edit, record.read, record.submit, request.cancel, request.read, review.decide, review.read, role.catalogue, role.read, schedule.manage, schedule.read, settings.edit, settings.read, share.read, share.request, share.revoke, staff.read, unit.manage, unit.read, work.assign, work.cancel, work.comment, work.create, work.edit, work.read, work.reopen, work.review, workload.read |
| HEAD_OF_DEPARTMENT | Head of department | DEPARTMENT | CONTROLLED | appointment.assign, appointment.end, appointment.read, business.read, calendar.read, decision.claim, decision.escalate, decision.read, decision.route, decision.vote, delegate.create, delegate.read, delegate.revoke, dept.catalogue, dept.edit, dept.read, exception.read, execution.check, execution.correct, execution.read, execution.retry, execution.start, exit.read, grant.assign, grant.read, grant.revoke, history.read, legal.intake, legal.read, line.manage, member.read, notice.publish, offer.manage, offer.publish, offer.read, office.manage, office.read, operation.read, org.read, plan.manage, plan.read, plan.submit, policy.read, proof.read, queue.assign, queue.read, record.create, record.edit, record.read, record.submit, request.cancel, request.read, review.decide, review.read, role.catalogue, role.read, schedule.manage, schedule.read, settings.edit, settings.read, share.read, share.request, share.revoke, staff.read, unit.manage, unit.read, work.assign, work.cancel, work.comment, work.create, work.edit, work.read, work.reopen, work.review, workload.read |
| UNIT_MANAGER | Unit manager | UNIT | SUBORDINATE | appointment.read, decision.claim, decision.read, decision.vote, dept.read, office.read, org.read, plan.read, proof.read, queue.assign, queue.read, schedule.manage, schedule.read, staff.read, unit.read, work.assign, work.cancel, work.comment, work.create, work.edit, work.read, work.reopen, work.review, workload.read |
| UNIT_LEAD | Unit lead | UNIT | SUBORDINATE | proof.read, schedule.read, staff.read, unit.read, work.assign, work.comment, work.create, work.edit, work.read, work.review, workload.read |
| QUEUE_SPECIALIST | Queue specialist | DEPARTMENT | SUBORDINATE | offer.read, queue.read |
| WORK_REVIEWER | Work reviewer | UNIT | SUBORDINATE | proof.read, work.comment, work.read, work.review |
| COMPANY_SECRETARY | Company secretary | ENTITY | CONTROLLED | body.manage, body.read, calendar.manage, calendar.read, change.read, clause.read, decision.claim, decision.escalate, decision.read, decision.route, decision.vote, entity.read, filing.manage, history.read, hold.issue, hold.read, meeting.manage, meeting.read, motion.decide, motion.manage, motion.read, obligation.manage, obligation.read, ownership.read, record.archive, record.create, record.edit, record.read, record.sign, record.submit, secretariat.read, secretariat.report |
| LEGAL_COUNSEL | Legal counsel | ENTITY | CONTROLLED | change.assess, change.read, clause.manage, clause.read, decision.claim, decision.escalate, decision.read, decision.route, decision.vote, hold.issue, hold.read, hold.release, legal.decide, legal.intake, legal.manage, legal.read, obligation.read, record.create, record.edit, record.read, record.sign, record.submit |
| SECURITY_OFFICER | Security officer | ENTITY | CONTROLLED | access.review, audit.read, decision.claim, decision.escalate, decision.read, decision.route, decision.vote, delegate.read, emergency.decide, emergency.end, grant.read, member.suspend, review.decide, review.read, role.catalogue, role.read, security.contain, security.intake, security.read, security.report, security.review, service.read, session.review, session.revoke |
| SECURITY_RESTORE_REVIEWER | Independent restoration reviewer | ENTITY | CONTROLLED | decision.claim, decision.escalate, decision.read, decision.route, decision.vote, security.read, security.restore, security.review |
| IT_OFFICER | IT officer | ENTITY | CONTROLLED | device.read, device.register, device.transfer, it.catalogue, it.catalogue.manage, it.handle, it.read, it.report, recovery.open, service.read, session.review, site.read |
| INCIDENT_OPERATOR | Incident operator | ENTITY | CONTROLLED | emergency.end, emergency.request, exception.read, health.read |
| PLATFORM_OPERATOR | Platform operator | ENTITY | CONTROLLED | exception.manage, exception.read, execution.check, execution.read, health.read, job.read, job.retry, migration.read, operation.read, settings.read |
| PEOPLE_OFFICER | People officer | ENTITY | CONTROLLED | appointment.read, decision.claim, decision.escalate, decision.read, decision.route, decision.vote, dept.read, exit.close, exit.manage, exit.read, exit.start, exit.transfer, member.activate, member.join, member.read, member.restore, member.suspend, office.read, org.read, session.review, session.revoke, staff.read |
| FINANCE_REVIEWER | Finance reviewer | ENTITY | CONTROLLED | decision.claim, decision.escalate, decision.read, decision.route, decision.vote, mandate.read, plan.read |
| AUDITOR | Internal auditor | ENTITY | CONTROLLED | audit.read, delegate.read, exception.read, grant.read, history.read, hold.read, review.read, role.read |

## Duties that may not be held together

| Duties |
| --- |
| ["SECURITY_OFFICER","SECURITY_RESTORE_REVIEWER"] |
| ["SECURITY_OFFICER","IT_OFFICER"] |
| ["SECURITY_OFFICER","INCIDENT_OPERATOR"] |
| ["AUDITOR","CHIEF_OFFICER"] |
| ["AUDITOR","HEAD_OF_DEPARTMENT"] |
| ["AUDITOR","PEOPLE_OFFICER"] |
| ["AUDITOR","PLATFORM_OPERATOR"] |
| ["FOUNDER","INDEPENDENT_ALTERNATE"] |

## Actions

| Action | Record | Effects | Two-factor | Sensitivity | May be delegated |
| --- | --- | --- | --- | --- | --- |
| access.appeal | GRANT | POST /access/appeals | NONE | NORMAL |  |
| access.explain | GRANT | POST /access/explain | NONE | NORMAL |  |
| access.review | GRANT | GET /access/changes | ALWAYS | SENSITIVE |  |
| appointment.assign | APPOINTMENT | POST /appointments | ALWAYS | SENSITIVE |  |
| appointment.end | APPOINTMENT | POST /appointments/{id}/end | ALWAYS | SENSITIVE |  |
| appointment.move | APPOINTMENT | POST /moves | ALWAYS | SENSITIVE |  |
| appointment.read | APPOINTMENT | GET /appointments, GET /people/{id}/assignments | NONE | NORMAL | yes |
| audit.read | AUDIT | GET /audit | ALWAYS | RESTRICTED |  |
| body.manage | BODY | POST /bodies, POST /bodies/{id}/seats, POST /seats/{id}/end | ALWAYS | SENSITIVE |  |
| body.read | BODY | GET /bodies | NONE | NORMAL |  |
| business.manage | BUSINESS | POST /businesses, PATCH /businesses/{id} | ALWAYS | SENSITIVE |  |
| business.read | BUSINESS | GET /businesses | NONE | NORMAL |  |
| calendar.manage | CALENDAR | POST /calendars | ALWAYS | SENSITIVE |  |
| calendar.read | CALENDAR | GET /calendars | NONE | NORMAL | yes |
| change.apply | CHANGE | POST /changes/{id}/apply | ALWAYS | SENSITIVE |  |
| change.assess | CHANGE | POST /changes/{id}/impact | NONE | NORMAL |  |
| change.create | CHANGE | POST /changes | NONE | NORMAL |  |
| change.read | CHANGE | GET /changes, GET /changes/{id} | NONE | NORMAL |  |
| change.submit | CHANGE | POST /changes/{id}/submit | ALWAYS | SENSITIVE |  |
| clause.manage | CLAUSE | POST /legal/clauses | ALWAYS | SENSITIVE |  |
| clause.read | CLAUSE | GET /legal/clauses | NONE | NORMAL |  |
| decision.claim | STEP | POST /steps/{id}/claim | NONE | NORMAL | yes |
| decision.escalate | STEP | POST /steps/{id}/escalate | NONE | NORMAL | yes |
| decision.read | STEP | GET /decisions/pending | NONE | NORMAL | yes |
| decision.route | STEP | POST /steps/{id}/reassign | ALWAYS | SENSITIVE | yes |
| decision.vote | STEP | POST /steps/{id}/decide | ALWAYS | SENSITIVE | yes |
| delegate.create | DELEGATION | POST /delegations | ALWAYS | SENSITIVE |  |
| delegate.read | DELEGATION | GET /delegations | NONE | NORMAL |  |
| delegate.revoke | DELEGATION | POST /delegations/{id}/revoke | ALWAYS | SENSITIVE |  |
| dept.catalogue | DEPARTMENT | GET /department-templates | NONE | NORMAL |  |
| dept.create | DEPARTMENT | POST /departments | ALWAYS | SENSITIVE |  |
| dept.edit | DEPARTMENT | PATCH /departments/{id} | NONE | NORMAL |  |
| dept.lifecycle | DEPARTMENT | POST /departments/{id}/state | ALWAYS | SENSITIVE |  |
| dept.read | DEPARTMENT | GET /departments, GET /departments/{id} | NONE | NORMAL | yes |
| device.read | DEVICE | GET /it/devices | NONE | NORMAL | yes |
| device.register | DEVICE | POST /it/devices | NONE | NORMAL |  |
| device.transfer | DEVICE | POST /it/devices/{id}/custody | ALWAYS | SENSITIVE |  |
| emergency.decide | EMERGENCY | POST /emergencies/{id}/decide | ALWAYS | RESTRICTED |  |
| emergency.end | EMERGENCY | POST /emergencies/{id}/end | ALWAYS | RESTRICTED |  |
| emergency.request | EMERGENCY | POST /emergencies | ALWAYS | RESTRICTED |  |
| entity.create | ENTITY | POST /entities | ALWAYS | SENSITIVE |  |
| entity.edit | ENTITY | PATCH /entities/{id} | ALWAYS | SENSITIVE |  |
| entity.read | ENTITY | GET /entities, GET /entities/{id} | NONE | NORMAL |  |
| exception.manage | EXCEPTION | POST /exceptions/{id}/events | NONE | NORMAL |  |
| exception.read | EXCEPTION | GET /exceptions, GET /exceptions/{id} | NONE | NORMAL | yes |
| execution.check | EXECUTION | POST /executions/{id}/readback | ALWAYS | SENSITIVE |  |
| execution.correct | EXECUTION | POST /executions/{id}/correct | ALWAYS | SENSITIVE |  |
| execution.read | EXECUTION | GET /executions/{id} | NONE | NORMAL |  |
| execution.retry | EXECUTION | POST /executions/{id}/retry | ALWAYS | SENSITIVE |  |
| execution.start | EXECUTION | POST /requests/{id}/execute | ALWAYS | SENSITIVE |  |
| exit.close | OFFBOARDING | POST /offboarding/{id}/complete | ALWAYS | SENSITIVE |  |
| exit.manage | OFFBOARDING | POST /offboarding/{id}/retry | ALWAYS | SENSITIVE |  |
| exit.read | OFFBOARDING | GET /offboarding/{id} | NONE | NORMAL |  |
| exit.start | OFFBOARDING | POST /offboarding | ALWAYS | SENSITIVE |  |
| exit.transfer | OFFBOARDING | POST /offboarding/{id}/handover | ALWAYS | SENSITIVE |  |
| export.create | EXPORT | POST /exports | ALWAYS | RESTRICTED |  |
| export.read | EXPORT | GET /exports/{id} | ALWAYS | RESTRICTED |  |
| filing.manage | FILING | POST /secretariat/filings, POST /secretariat/filings/{id}/receipt | ALWAYS | SENSITIVE |  |
| grant.assign | GRANT | POST /grants | ALWAYS | SENSITIVE |  |
| grant.read | GRANT | GET /grants | NONE | NORMAL |  |
| grant.revoke | GRANT | POST /grants/{id}/revoke | ALWAYS | SENSITIVE |  |
| health.read | READINESS | GET /readiness | NONE | NORMAL |  |
| history.read | REVISION | GET /history | NONE | NORMAL |  |
| hold.issue | HOLD | POST /holds | ALWAYS | RESTRICTED |  |
| hold.read | HOLD | GET /holds | ALWAYS | RESTRICTED |  |
| hold.release | HOLD | POST /holds/{id}/release | ALWAYS | RESTRICTED |  |
| it.catalogue | TICKET | GET /it/catalogue | NONE | NORMAL |  |
| it.catalogue.manage | TICKET | POST /it/catalogue | ALWAYS | SENSITIVE |  |
| it.handle | TICKET | POST /it/tickets/{id}/events | NONE | NORMAL | yes |
| it.open | TICKET | POST /it/tickets | NONE | NORMAL |  |
| it.read | TICKET | GET /it/tickets, GET /it/tickets/{id} | NONE | NORMAL | yes |
| it.report | TICKET | GET /it/metrics | NONE | NORMAL | yes |
| job.read | JOB | GET /jobs | ALWAYS | RESTRICTED |  |
| job.retry | JOB | POST /jobs/{id}/retry | ALWAYS | RESTRICTED |  |
| legal.decide | MATTER | POST /legal/matters/{id}/clearance | ALWAYS | RESTRICTED |  |
| legal.intake | MATTER | POST /legal/matters | NONE | RESTRICTED |  |
| legal.manage | MATTER | POST /legal/matters/{id}/events | ALWAYS | RESTRICTED |  |
| legal.read | MATTER | GET /legal/matters, GET /legal/matters/{id} | MIXED | RESTRICTED |  |
| line.manage | REPORTING_LINE | POST /reporting-lines, POST /reporting-lines/{id}/end | ALWAYS | SENSITIVE |  |
| mandate.manage | MANDATE | POST /mandates, POST /mandates/{id}/end | ALWAYS | SENSITIVE |  |
| mandate.read | MANDATE | GET /mandates | NONE | NORMAL |  |
| meeting.manage | MEETING | POST /meetings, POST /meetings/{id}/open, POST /meetings/{id}/close | MIXED | NORMAL |  |
| meeting.read | MEETING | GET /meetings | NONE | NORMAL |  |
| member.activate | MEMBERSHIP | POST /memberships/{id}/activate | ALWAYS | SENSITIVE |  |
| member.join | MEMBERSHIP | POST /memberships | ALWAYS | SENSITIVE |  |
| member.read | MEMBERSHIP | GET /memberships/{id} | NONE | NORMAL |  |
| member.restore | MEMBERSHIP | POST /memberships/{id}/restore | ALWAYS | SENSITIVE |  |
| member.suspend | MEMBERSHIP | POST /memberships/{id}/suspend | ALWAYS | SENSITIVE |  |
| migration.read | MIGRATION_RUN | GET /migration-runs/{id} | ALWAYS | RESTRICTED |  |
| motion.decide | MOTION | POST /motions/{id}/decide | ALWAYS | SENSITIVE |  |
| motion.manage | MOTION | POST /meetings/{id}/motions | NONE | NORMAL |  |
| motion.read | MOTION | GET /motions/{id} | NONE | NORMAL |  |
| motion.vote | MOTION | POST /motions/{id}/votes | ALWAYS | SENSITIVE |  |
| notice.publish | ANNOUNCEMENT | POST /announcements | ALWAYS | SENSITIVE |  |
| notice.read | ANNOUNCEMENT | GET /announcements | NONE | NORMAL |  |
| obligation.manage | OBLIGATION | POST /obligations, POST /obligations/{id}/events | NONE | NORMAL |  |
| obligation.read | OBLIGATION | GET /obligations | NONE | NORMAL | yes |
| offer.manage | SERVICE | POST /services | NONE | NORMAL | yes |
| offer.publish | SERVICE | POST /services/{id}/publish | ALWAYS | SENSITIVE |  |
| offer.read | SERVICE | GET /services | NONE | NORMAL | yes |
| office.manage | OFFICE | POST /offices, PATCH /offices/{id} | MIXED | NORMAL |  |
| office.read | OFFICE | GET /offices | NONE | NORMAL | yes |
| operation.read | OPERATION | GET /operations/{id} | NONE | NORMAL |  |
| org.read | OFFICE | GET /org/tree | NONE | NORMAL | yes |
| ownership.change | OWNERSHIP | POST /ownerships | ALWAYS | SENSITIVE |  |
| ownership.read | OWNERSHIP | GET /ownerships | NONE | NORMAL |  |
| plan.manage | PLAN | POST /plans | NONE | NORMAL | yes |
| plan.read | PLAN | GET /plans | NONE | NORMAL | yes |
| plan.submit | PLAN | POST /plans/{id}/submit | NONE | NORMAL | yes |
| policy.design | POLICY | POST /policies | ALWAYS | SENSITIVE |  |
| policy.preview | POLICY | POST /policies/{id}/simulate | ALWAYS | SENSITIVE |  |
| policy.publish | POLICY | POST /policies/{id}/publish | ALWAYS | SENSITIVE |  |
| policy.read | POLICY | GET /policies | NONE | NORMAL | yes |
| policy.retire | POLICY | POST /policies/{id}/retire | ALWAYS | SENSITIVE |  |
| proof.add | EVIDENCE | POST /evidence, POST /evidence/{id}/complete | NONE | NORMAL | yes |
| proof.read | EVIDENCE | GET /evidence/{id}, POST /evidence/{id}/download, GET /evidence/{id}/content | NONE | NORMAL | yes |
| queue.assign | REQUEST | POST /department-inbox/{id}/assign | NONE | NORMAL | yes |
| queue.read | REQUEST | GET /queues, GET /department-inbox | NONE | NORMAL | yes |
| record.archive | RECORD | POST /records/{id}/archive | ALWAYS | SENSITIVE |  |
| record.create | RECORD | POST /records | NONE | NORMAL |  |
| record.edit | RECORD | POST /records/{id}/versions | NONE | NORMAL |  |
| record.read | RECORD | GET /records, GET /records/{id} | NONE | NORMAL |  |
| record.sign | RECORD | POST /records/{id}/sign | ALWAYS | SENSITIVE |  |
| record.submit | RECORD | POST /records/{id}/submit | NONE | NORMAL |  |
| recovery.open | TICKET | POST /it/recovery | ALWAYS | RESTRICTED |  |
| request.appeal | REQUEST | POST /requests/{id}/appeal | NONE | NORMAL |  |
| request.cancel | REQUEST | POST /requests/{id}/cancel | NONE | NORMAL |  |
| request.close | REQUEST | POST /requests/{id}/close | NONE | NORMAL |  |
| request.create | REQUEST | POST /requests | NONE | NORMAL |  |
| request.edit | REQUEST | PATCH /requests/{id} | NONE | NORMAL |  |
| request.read | REQUEST | GET /requests, GET /requests/{id}, GET /requests/{id}/timeline | NONE | NORMAL | yes |
| request.reopen | REQUEST | POST /requests/{id}/reopen | NONE | NORMAL |  |
| request.revise | REQUEST | POST /requests/{id}/revise | NONE | NORMAL |  |
| request.submit | REQUEST | POST /requests/{id}/submit | NONE | NORMAL |  |
| request.withdraw | REQUEST | POST /requests/{id}/withdraw | NONE | NORMAL |  |
| review.decide | REVIEW | POST /reviews/{id}/decide | ALWAYS | SENSITIVE |  |
| review.read | REVIEW | GET /reviews | NONE | NORMAL |  |
| role.catalogue | ROLE | GET /actions | NONE | NORMAL |  |
| role.design | ROLE | POST /roles, POST /roles/{id}/versions | ALWAYS | SENSITIVE |  |
| role.publish | ROLE | POST /roles/{id}/publish | ALWAYS | SENSITIVE |  |
| role.read | ROLE | GET /roles | NONE | NORMAL |  |
| schedule.manage | SCHEDULE | POST /schedules, POST /schedules/{id}/state | NONE | NORMAL | yes |
| schedule.read | SCHEDULE | GET /schedules | NONE | NORMAL | yes |
| search.use | SEARCH | GET /search | NONE | NORMAL |  |
| secretariat.read | RECORD | GET /secretariat/register | NONE | NORMAL |  |
| secretariat.report | RECORD | GET /secretariat/metrics | NONE | NORMAL |  |
| security.contain | SECURITY_CASE | POST /security/cases/{id}/contain | ALWAYS | RESTRICTED |  |
| security.intake | SECURITY_CASE | POST /security/cases | ALWAYS | RESTRICTED |  |
| security.read | SECURITY_CASE | GET /security/signals, GET /security/cases/{id} | ALWAYS | RESTRICTED |  |
| security.report | SECURITY_CASE | GET /security/metrics | ALWAYS | RESTRICTED |  |
| security.restore | SECURITY_CASE | POST /security/cases/{id}/restore | ALWAYS | RESTRICTED |  |
| security.review | SECURITY_CASE | GET /security/conflicts, POST /security/cases/{id}/review | ALWAYS | RESTRICTED |  |
| self.access | PERSON | GET /me/access | NONE | NORMAL |  |
| self.attendance | PERSON | GET /me/attendance | NONE | NORMAL |  |
| self.calendar | PERSON | GET /me/calendar | NONE | NORMAL |  |
| self.context | PERSON | GET /me/contexts, GET /me/capabilities | NONE | NORMAL |  |
| self.document | PERSON | GET /me/documents | NONE | NORMAL |  |
| self.follow | PERSON | PUT /me/follows/{type}/{id} | NONE | NORMAL |  |
| self.home | PERSON | GET /me/home, GET /me/services | NONE | NORMAL |  |
| self.inbox | PERSON | GET /me/inbox, POST /me/inbox/{id}/ack | NONE | NORMAL |  |
| self.leave | PERSON | GET /me/leave | NONE | NORMAL |  |
| self.pay | PERSON | GET /me/pay-history | ALWAYS | RESTRICTED |  |
| self.preferences | PERSON | PUT /me/preferences | NONE | NORMAL |  |
| self.profile | PERSON | GET /me/profile | NONE | NORMAL |  |
| self.view | PERSON | GET /me/views, POST /me/views, DELETE /me/views/{id} | NONE | NORMAL |  |
| service.manage | SERVICE_IDENTITY | POST /service-identities, POST /service-identities/{id}/rotate, POST /service-identities/{id}/disable | ALWAYS | RESTRICTED |  |
| service.read | SERVICE_IDENTITY | GET /service-identities | NONE | RESTRICTED |  |
| session.review | ACCOUNT | GET /accounts/{id}/sessions | ALWAYS | RESTRICTED |  |
| session.revoke | ACCOUNT | POST /accounts/{id}/revoke | ALWAYS | RESTRICTED |  |
| settings.edit | SETTING | POST /settings | ALWAYS | SENSITIVE |  |
| settings.publish | SETTING | POST /settings/{id}/publish, POST /settings/{id}/restore | ALWAYS | SENSITIVE |  |
| settings.read | SETTING | GET /settings | NONE | NORMAL |  |
| share.read | SHARE | GET /shares | NONE | NORMAL |  |
| share.request | SHARE | POST /shares | NONE | NORMAL |  |
| share.revoke | SHARE | POST /shares/{id}/revoke | NONE | NORMAL |  |
| site.manage | SITE | POST /sites, PATCH /sites/{id} | NONE | NORMAL |  |
| site.read | SITE | GET /sites | NONE | NORMAL |  |
| staff.read | PERSON | GET /departments/{id}/staff | NONE | NORMAL | yes |
| type.design | REQUEST_TYPE | POST /request-types | ALWAYS | SENSITIVE |  |
| type.publish | REQUEST_TYPE | POST /request-types/{id}/publish | ALWAYS | SENSITIVE |  |
| type.read | REQUEST_TYPE | GET /request-types, GET /request-types/{id} | NONE | NORMAL | yes |
| unit.manage | UNIT | POST /units, PATCH /units/{id}, POST /units/{id}/state | MIXED | NORMAL | yes |
| unit.read | UNIT | GET /units | NONE | NORMAL | yes |
| work.assign | WORK | POST /work/{id}/assign | NONE | NORMAL | yes |
| work.cancel | WORK | POST /work/{id}/cancel | NONE | NORMAL | yes |
| work.comment | WORK | POST /work/{id}/comments | NONE | NORMAL | yes |
| work.create | WORK | POST /work, POST /work/{id}/children | NONE | NORMAL | yes |
| work.edit | WORK | PATCH /work/{id}, POST /work/{id}/dependencies, DELETE /work/{id}/dependencies/{edgeId}, POST /work/{id}/checklist | NONE | NORMAL | yes |
| work.perform | WORK | POST /work/{id}/start, POST /work/{id}/submit, PATCH /work/{id}/checklist/{itemId} | NONE | NORMAL | yes |
| work.read | WORK | GET /work, GET /work/{id}, GET /work/{id}/history | NONE | NORMAL | yes |
| work.reopen | WORK | POST /work/{id}/reopen | NONE | NORMAL | yes |
| work.respond | WORK | POST /work/{id}/respond | NONE | NORMAL | yes |
| work.review | WORK | POST /work/{id}/review | NONE | NORMAL | yes |
| work.time | WORK | POST /work/{id}/time | NONE | NORMAL | yes |
| workload.read | WORK | GET /departments/{id}/workload | NONE | NORMAL | yes |

## Approval policies

| Policy | Kind | Stages |
| --- | --- | --- |
| CONTROLLED_DEFAULT | CONTROLLED_CHANGE | 1. Independent review (@controlled, 1 of 1) |
| RECORD_REVIEW | CONTROLLED_CHANGE | 1. Content review (record.submit, 1 of 1); 2. Legal review (legal.decide, 1 of 1) |
| STAFFING_DEFAULT | STAFFING | 1. Department sponsor (work.assign, 1 of 1); 2. People review (member.join, 1 of 1); 3. Finance confirmation (mandate.read, 1 of 1) |
| SPENDING_DEFAULT | SPENDING | 1. Budget owner (work.assign, 1 of 1); 2. Finance review (mandate.read, 1 of 1) |
| ACCESS_DEFAULT | ACCESS | 1. Data owner (share.request, 1 of 1) |
| ACCESS_PRIVILEGED | ACCESS | 1. Data owner (share.request, 1 of 1); 2. Security review (security.review, 1 of 1) |
| ACCESS_APPEAL | ACCESS | 1. Independent appeal review (access.review, 1 of 1) |
| TRAVEL_DEFAULT | TRAVEL | 1. Manager (work.assign, 1 of 1); 2. Cost owner (mandate.read, 1 of 1) |
| LEAVE_DEFAULT | LEAVE | 1. Coverage review (work.assign, 1 of 1) |
| PURCHASING_DEFAULT | PURCHASING | 1. Budget owner (work.assign, 1 of 1); 2. Finance review (mandate.read, 1 of 1) |
| EXCEPTION_DEFAULT | POLICY_EXCEPTION | 1. Accountable owner (work.assign, 1 of 1); 2. Independent risk review (policy.publish, 1 of 1) |
| PUBLICATION_DEFAULT | PUBLICATION | 1. Publishing owner (work.review, 1 of 1) |
| PRODUCT_ACTION_DEFAULT | PRODUCT_ACTION | 1. Accountable owner (work.assign, 1 of 1) |

## Request types

| Type | Name | Policy | Carried out by |
| --- | --- | --- | --- |
| CONTROLLED_CHANGE | Controlled change | CONTROLLED_DEFAULT | HQ_CONTROLLED |
| RECORD_REVIEW | Corporate record review | RECORD_REVIEW | HQ_CONTROLLED |
| STAFFING | Staffing request | STAFFING_DEFAULT | HQ_PLANNING |
| SPENDING | Spending approval | SPENDING_DEFAULT | HQ_PLANNING |
| ACCESS | Access to one item | ACCESS_DEFAULT | HQ_ACCESS |
| ACCESS_PRIVILEGED | Privileged or role access | ACCESS_PRIVILEGED | HQ_ACCESS |
| ACCESS_APPEAL | Access appeal | ACCESS_APPEAL | HQ_APPEAL |
| TRAVEL | Travel approval | TRAVEL_DEFAULT | HQ_PLANNING |
| LEAVE | Leave coverage | LEAVE_DEFAULT | HR_LEAVE |
| PURCHASING | Purchase request | PURCHASING_DEFAULT | HQ_PLANNING |
| POLICY_EXCEPTION | Policy exception | EXCEPTION_DEFAULT | HQ_PLANNING |
| PUBLICATION | Publication approval | PUBLICATION_DEFAULT | MARKETING_PUBLICATION |
| PRODUCT_ACTION | Product action | PRODUCT_ACTION_DEFAULT | PRODUCT_ACTION |
