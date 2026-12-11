-- SameDay (driver runs, plant cleaning, counts) moved in from its own project (mdc-runs) on 12 Dec 2026.
-- Generated from that database by scripts/hangr_platform/sameday_move.py in the AIOS workspace;
-- applied with check_function_bodies off. Schema only, no data.
create schema if not exists sameday;

grant usage on schema sameday to anon, authenticated, service_role;

set local search_path = sameday, extensions;

set local check_function_bodies = off;

create sequence sameday.driver_login_attempts_id_seq;

create sequence sameday.stop_events_id_seq;

create sequence sameday.crew_login_attempts_id_seq;

create table sameday.admins (
  user_id uuid not null,
  business_id uuid not null,
  full_name text,
  role text default 'admin'::text not null,
  created_at timestamp with time zone default now() not null
);

create table sameday.alert_acks (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  alert_key text not null,
  context text not null,
  note text,
  acked_by uuid,
  acked_at timestamp with time zone default now() not null,
  snooze_until timestamp with time zone default (now() + '7 days'::interval) not null
);

create table sameday.businesses (
  id uuid default gen_random_uuid() not null,
  slug text not null,
  name text not null,
  timezone text default 'Australia/Melbourne'::text not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null
);

create table sameday.calendar_exceptions (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  route_id uuid,
  exception_date date not null,
  action text not null,
  label text,
  created_at timestamp with time zone default now() not null
);

create table sameday.clean_areas (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  slug text not null,
  name text not null,
  note text,
  seq integer default 100 not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null
);

create table sameday.clean_checks (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  task_id uuid not null,
  period_key date not null,
  done_on date not null,
  status text not null,
  note text,
  crew_id uuid,
  done_by_user uuid,
  done_name text,
  done_at timestamp with time zone default now() not null,
  resolved_at timestamp with time zone,
  resolved_name text,
  resolved_note text
);

create table sameday.clean_roster (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  area_id uuid not null,
  task_id uuid,
  period text not null,
  period_start date not null,
  crew_id uuid not null,
  updated_by text,
  updated_at timestamp with time zone default now() not null
);

create table sameday.clean_tasks (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  area_id uuid not null,
  equipment_id uuid,
  title text not null,
  detail text,
  frequency text not null,
  weekdays smallint[] default '{1,2,3,4,5}'::smallint[] not null,
  due_weekday smallint default 1 not null,
  due_day smallint default 1 not null,
  done_by text default 'staff'::text not null,
  seq integer default 100 not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table sameday.count_accounts (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  slug text not null,
  name text not null,
  note text,
  cadence text default 'weekly'::text not null,
  seq integer default 0 not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null
);

create table sameday.count_entries (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  item_id uuid not null,
  count_date date not null,
  qty integer not null,
  entered_by uuid,
  entered_name text,
  updated_at timestamp with time zone default now() not null
);

create table sameday.count_export_keys (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  key_hash bytea not null,
  label text not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null
);

create table sameday.count_items (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  account_id uuid not null,
  slug text not null,
  label text not null,
  seq integer default 0 not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null
);

create table sameday.count_weeks (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  week_start date not null,
  finished_at timestamp with time zone,
  finished_by uuid,
  finished_name text,
  collected_at timestamp with time zone,
  collected_note text
);

create table sameday.crew (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  display_name text not null,
  phone text,
  pin_hash text,
  is_active boolean default true not null,
  sort_order integer default 100 not null,
  locked_until timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  eh_employee_id bigint,
  team text
);

create table sameday.crew_login_attempts (
  id bigint generated always as identity not null,
  crew_id uuid not null,
  business_id uuid not null,
  succeeded boolean not null,
  attempted_at timestamp with time zone default now() not null
);

create table sameday.crew_sessions (
  id uuid default gen_random_uuid() not null,
  crew_id uuid not null,
  token_hash bytea not null,
  issued_at timestamp with time zone default now() not null,
  expires_at timestamp with time zone default (now() + '30 days'::interval) not null,
  last_seen_at timestamp with time zone default now() not null,
  revoked_at timestamp with time zone,
  user_agent text
);

create table sameday.customers (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  name text not null,
  address_line text,
  suburb text,
  postcode text,
  phone text,
  contact_name text,
  standing_order text,
  notes text,
  access_notes text,
  earliest_time time without time zone,
  external_ref text,
  price_rise_date date,
  price_rise_pct numeric(5,2),
  lat numeric(9,6),
  lng numeric(9,6),
  archived_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table sameday.driver_login_attempts (
  id bigint generated always as identity not null,
  driver_id uuid,
  business_id uuid,
  succeeded boolean not null,
  attempted_at timestamp with time zone default now() not null
);

create table sameday.driver_message_reads (
  message_id uuid not null,
  driver_id uuid not null,
  read_at timestamp with time zone default now() not null,
  reply text
);

create table sameday.driver_messages (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  driver_id uuid,
  body text not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  expires_at timestamp with time zone default (now() + '7 days'::interval) not null
);

create table sameday.driver_sessions (
  id uuid default gen_random_uuid() not null,
  driver_id uuid not null,
  token_hash bytea not null,
  issued_at timestamp with time zone default now() not null,
  expires_at timestamp with time zone default (now() + '30 days'::interval) not null,
  last_seen_at timestamp with time zone default now() not null,
  revoked_at timestamp with time zone,
  user_agent text
);

create table sameday.drivers (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  display_name text not null,
  phone text,
  pin_hash text,
  is_active boolean default true not null,
  sort_order integer default 100 not null,
  locked_until timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table sameday.equipment (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  area_id uuid,
  slug text not null,
  name text not null,
  make text,
  model text,
  serial_no text,
  location text,
  installed_on date,
  provider_name text,
  provider_contact text,
  provider_phone text,
  provider_email text,
  notes text,
  seq integer default 100 not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table sameday.import_batches (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  kind text not null,
  filename text,
  raw_payload jsonb,
  summary jsonb,
  imported_by uuid,
  created_at timestamp with time zone default now() not null
);

create table sameday.invites (
  email text not null,
  business_id uuid not null,
  role text default 'staff'::text not null,
  full_name text,
  invited_by uuid,
  invited_at timestamp with time zone default now() not null,
  accepted_at timestamp with time zone
);

create table sameday.report_recipients (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  email text not null,
  full_name text,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null
);

create table sameday.report_sends (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  kind text default 'daily'::text not null,
  service_date date not null,
  claimed_at timestamp with time zone default now() not null,
  sent_at timestamp with time zone,
  attempts integer default 1 not null,
  provider_id text,
  recipients text[]
);

create table sameday.route_stops (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  route_id uuid not null,
  customer_id uuid,
  kind text default 'customer'::text not null,
  label text,
  tickable boolean default false not null,
  weekday smallint not null,
  visit_no smallint default 1 not null,
  seq integer default 0 not null,
  scheduled_time time without time zone,
  earliest_time time without time zone,
  standing_order text,
  stop_notes text,
  frequency text default 'weekly'::text not null,
  anchor_date date,
  nth_of_month smallint,
  active_from date default CURRENT_DATE not null,
  active_to date,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table sameday.routes (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  name text not null,
  default_driver_id uuid,
  start_time time without time zone,
  is_active boolean default true not null,
  sort_order integer default 100 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table sameday.run_days (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  route_id uuid not null,
  service_date date not null,
  driver_id uuid,
  vehicle_log_id uuid,
  status text default 'planned'::text not null,
  cancel_reason text,
  generated_at timestamp with time zone default now() not null,
  generated_from text default 'template'::text not null,
  started_at timestamp with time zone,
  completed_at timestamp with time zone,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table sameday.run_stops (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  run_day_id uuid not null,
  customer_id uuid,
  route_stop_id uuid,
  assigned_driver_id uuid,
  kind text default 'customer'::text not null,
  label text,
  tickable boolean default true not null,
  seq integer default 0 not null,
  scheduled_time time without time zone,
  earliest_time time without time zone,
  customer_name text,
  address_line text,
  suburb text,
  phone text,
  contact_name text,
  standing_order text,
  access_notes text,
  origin text default 'template'::text not null,
  status text default 'pending'::text not null,
  issue_reason text,
  issue_note text,
  marked_at timestamp with time zone,
  recorded_at timestamp with time zone,
  marked_by_driver_id uuid,
  skipped_reason text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  loaded_at timestamp with time zone,
  loaded_by_driver_id uuid
);

create table sameday.stop_events (
  id bigint generated always as identity not null,
  run_stop_id uuid not null,
  client_event_id uuid not null,
  driver_id uuid,
  actor text default 'driver'::text not null,
  action text not null,
  issue_reason text,
  issue_note text,
  marked_at timestamp with time zone not null,
  recorded_at timestamp with time zone default now() not null,
  was_offline boolean default false not null
);

create table sameday.vehicle_check_items (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  label text not null,
  sort_order integer default 100 not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  ok_answer text default 'yes'::text not null
);

create table sameday.vehicle_logs (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  vehicle_id uuid not null,
  driver_id uuid not null,
  service_date date not null,
  started_at timestamp with time zone default now() not null,
  ended_at timestamp with time zone,
  odometer_start integer,
  odometer_end integer,
  answers jsonb default '[]'::jsonb not null,
  failed boolean default false not null,
  skipped boolean default false not null,
  skip_reason text,
  created_at timestamp with time zone default now() not null,
  odometer_overridden boolean default false not null,
  odometer_prev integer
);

create table sameday.vehicles (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  rego text not null,
  label text not null,
  make_model text,
  odometer integer,
  odometer_at timestamp with time zone,
  service_due_date date,
  service_due_km integer,
  service_interval_km integer,
  rego_expiry date,
  is_active boolean default true not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

alter sequence sameday.driver_login_attempts_id_seq owned by sameday.driver_login_attempts.id;

alter sequence sameday.stop_events_id_seq owned by sameday.stop_events.id;

alter sequence sameday.crew_login_attempts_id_seq owned by sameday.crew_login_attempts.id;

alter table sameday.admins add constraint admins_pkey PRIMARY KEY (user_id, business_id);

alter table sameday.alert_acks add constraint alert_acks_pkey PRIMARY KEY (id);

alter table sameday.businesses add constraint businesses_pkey PRIMARY KEY (id);

alter table sameday.calendar_exceptions add constraint calendar_exceptions_pkey PRIMARY KEY (id);

alter table sameday.clean_areas add constraint clean_areas_pkey PRIMARY KEY (id);

alter table sameday.clean_checks add constraint clean_checks_pkey PRIMARY KEY (id);

alter table sameday.clean_roster add constraint clean_roster_pkey PRIMARY KEY (id);

alter table sameday.clean_tasks add constraint clean_tasks_pkey PRIMARY KEY (id);

alter table sameday.count_accounts add constraint count_accounts_pkey PRIMARY KEY (id);

alter table sameday.count_entries add constraint count_entries_pkey PRIMARY KEY (id);

alter table sameday.count_export_keys add constraint count_export_keys_pkey PRIMARY KEY (id);

alter table sameday.count_items add constraint count_items_pkey PRIMARY KEY (id);

alter table sameday.count_weeks add constraint count_weeks_pkey PRIMARY KEY (id);

alter table sameday.crew_login_attempts add constraint crew_login_attempts_pkey PRIMARY KEY (id);

alter table sameday.crew add constraint crew_pkey PRIMARY KEY (id);

alter table sameday.crew_sessions add constraint crew_sessions_pkey PRIMARY KEY (id);

alter table sameday.customers add constraint customers_pkey PRIMARY KEY (id);

alter table sameday.driver_login_attempts add constraint driver_login_attempts_pkey PRIMARY KEY (id);

alter table sameday.driver_message_reads add constraint driver_message_reads_pkey PRIMARY KEY (message_id, driver_id);

alter table sameday.driver_messages add constraint driver_messages_pkey PRIMARY KEY (id);

alter table sameday.driver_sessions add constraint driver_sessions_pkey PRIMARY KEY (id);

alter table sameday.drivers add constraint drivers_pkey PRIMARY KEY (id);

alter table sameday.equipment add constraint equipment_pkey PRIMARY KEY (id);

alter table sameday.import_batches add constraint import_batches_pkey PRIMARY KEY (id);

alter table sameday.invites add constraint invites_pkey PRIMARY KEY (email);

alter table sameday.report_recipients add constraint report_recipients_pkey PRIMARY KEY (id);

alter table sameday.report_sends add constraint report_sends_pkey PRIMARY KEY (id);

alter table sameday.route_stops add constraint route_stops_pkey PRIMARY KEY (id);

alter table sameday.routes add constraint routes_pkey PRIMARY KEY (id);

alter table sameday.run_days add constraint run_days_pkey PRIMARY KEY (id);

alter table sameday.run_stops add constraint run_stops_pkey PRIMARY KEY (id);

alter table sameday.stop_events add constraint stop_events_pkey PRIMARY KEY (id);

alter table sameday.vehicle_check_items add constraint vehicle_check_items_pkey PRIMARY KEY (id);

alter table sameday.vehicle_logs add constraint vehicle_logs_pkey PRIMARY KEY (id);

alter table sameday.vehicles add constraint vehicles_pkey PRIMARY KEY (id);

alter table sameday.admins add constraint admins_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'staff'::text, 'factory'::text])));

alter table sameday.businesses add constraint businesses_slug_key UNIQUE (slug);

alter table sameday.calendar_exceptions add constraint calendar_exceptions_action_check CHECK ((action = ANY (ARRAY['no_run'::text, 'run_anyway'::text])));

alter table sameday.clean_areas add constraint clean_areas_business_id_slug_key UNIQUE (business_id, slug);

alter table sameday.clean_checks add constraint clean_checks_status_check CHECK ((status = ANY (ARRAY['done'::text, 'problem'::text])));

alter table sameday.clean_checks add constraint clean_checks_task_id_period_key_key UNIQUE (task_id, period_key);

alter table sameday.clean_roster add constraint clean_roster_period_check CHECK ((period = ANY (ARRAY['week'::text, 'month'::text])));

alter table sameday.clean_roster add constraint clean_roster_slot_uq UNIQUE NULLS NOT DISTINCT (business_id, area_id, task_id, period, period_start);

alter table sameday.clean_tasks add constraint clean_tasks_done_by_check CHECK ((done_by = ANY (ARRAY['staff'::text, 'provider'::text])));

alter table sameday.clean_tasks add constraint clean_tasks_due_day_check CHECK (((due_day >= 1) AND (due_day <= 31)));

alter table sameday.clean_tasks add constraint clean_tasks_due_weekday_check CHECK (((due_weekday >= 1) AND (due_weekday <= 7)));

alter table sameday.clean_tasks add constraint clean_tasks_frequency_check CHECK ((frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text, 'quarterly'::text, 'half_yearly'::text, 'yearly'::text])));

alter table sameday.count_accounts add constraint count_accounts_business_id_slug_key UNIQUE (business_id, slug);

alter table sameday.count_accounts add constraint count_accounts_cadence_check CHECK ((cadence = ANY (ARRAY['weekly'::text, 'fortnightly'::text, 'monthly'::text])));

alter table sameday.count_entries add constraint count_entries_business_id_item_id_count_date_key UNIQUE (business_id, item_id, count_date);

alter table sameday.count_entries add constraint count_entries_qty_check CHECK (((qty >= 0) AND (qty <= 100000)));

alter table sameday.count_export_keys add constraint count_export_keys_key_hash_key UNIQUE (key_hash);

alter table sameday.count_items add constraint count_items_business_id_account_id_slug_key UNIQUE (business_id, account_id, slug);

alter table sameday.count_weeks add constraint count_weeks_business_id_week_start_key UNIQUE (business_id, week_start);

alter table sameday.count_weeks add constraint count_weeks_week_start_check CHECK ((EXTRACT(isodow FROM week_start) = (1)::numeric));

alter table sameday.crew_sessions add constraint crew_sessions_token_hash_key UNIQUE (token_hash);

alter table sameday.driver_messages add constraint driver_messages_body_check CHECK ((btrim(body) <> ''::text));

alter table sameday.driver_sessions add constraint driver_sessions_token_hash_key UNIQUE (token_hash);

alter table sameday.equipment add constraint equipment_business_id_slug_key UNIQUE (business_id, slug);

alter table sameday.import_batches add constraint import_batches_kind_check CHECK ((kind = ANY (ARRAY['customers'::text, 'pattern'::text])));

alter table sameday.invites add constraint invites_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'staff'::text, 'factory'::text])));

alter table sameday.report_recipients add constraint report_recipients_email_ck CHECK ((POSITION(('@'::text) IN (email)) > 1));

alter table sameday.report_sends add constraint report_sends_business_id_kind_service_date_key UNIQUE (business_id, kind, service_date);

alter table sameday.route_stops add constraint route_stops_dates_ck CHECK (((active_to IS NULL) OR (active_to >= active_from)));

alter table sameday.route_stops add constraint route_stops_fortnight_ck CHECK (((frequency <> 'fortnightly'::text) OR (anchor_date IS NOT NULL)));

alter table sameday.route_stops add constraint route_stops_frequency_check CHECK ((frequency = ANY (ARRAY['weekly'::text, 'fortnightly'::text, 'monthly_nth'::text, 'on_call'::text])));

alter table sameday.route_stops add constraint route_stops_kind_check CHECK ((kind = ANY (ARRAY['customer'::text, 'depot'::text, 'target'::text, 'break'::text, 'note'::text])));

alter table sameday.route_stops add constraint route_stops_kind_ck CHECK (((kind = 'customer'::text) = (customer_id IS NOT NULL)));

alter table sameday.route_stops add constraint route_stops_label_ck CHECK (((kind = 'customer'::text) OR (label IS NOT NULL)));

alter table sameday.route_stops add constraint route_stops_monthly_ck CHECK (((frequency <> 'monthly_nth'::text) OR (nth_of_month IS NOT NULL)));

alter table sameday.route_stops add constraint route_stops_nth_of_month_check CHECK (((nth_of_month >= 1) AND (nth_of_month <= 5)));

alter table sameday.route_stops add constraint route_stops_weekday_check CHECK (((weekday >= 1) AND (weekday <= 7)));

alter table sameday.run_days add constraint run_days_generated_from_check CHECK ((generated_from = ANY (ARRAY['template'::text, 'manual'::text, 'import'::text])));

alter table sameday.run_days add constraint run_days_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'in_progress'::text, 'complete'::text, 'cancelled'::text])));

alter table sameday.run_stops add constraint run_stops_issue_ck CHECK (((status <> 'issue'::text) OR (issue_reason IS NOT NULL)));

alter table sameday.run_stops add constraint run_stops_issue_reason_check CHECK ((issue_reason = ANY (ARRAY['nobody_home'::text, 'nothing_ready'::text, 'other'::text])));

alter table sameday.run_stops add constraint run_stops_kind_check CHECK ((kind = ANY (ARRAY['customer'::text, 'depot'::text, 'target'::text, 'break'::text, 'note'::text])));

alter table sameday.run_stops add constraint run_stops_label_ck CHECK (((kind = 'customer'::text) OR (label IS NOT NULL)));

alter table sameday.run_stops add constraint run_stops_origin_check CHECK ((origin = ANY (ARRAY['template'::text, 'adhoc'::text, 'carried_over'::text])));

alter table sameday.run_stops add constraint run_stops_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'done'::text, 'issue'::text, 'skipped'::text])));

alter table sameday.stop_events add constraint stop_events_action_check CHECK ((action = ANY (ARRAY['done'::text, 'issue'::text, 'undo'::text, 'note'::text, 'created'::text, 'reassigned'::text, 'loaded'::text, 'unloaded'::text])));

alter table sameday.stop_events add constraint stop_events_actor_check CHECK ((actor = ANY (ARRAY['driver'::text, 'admin'::text, 'system'::text])));

alter table sameday.vehicle_check_items add constraint vehicle_check_items_ok_answer_check CHECK ((ok_answer = ANY (ARRAY['yes'::text, 'no'::text])));

alter table sameday.vehicle_logs add constraint vehicle_logs_odo_ck CHECK (((odometer_end IS NULL) OR (odometer_start IS NULL) OR (odometer_end >= odometer_start)));

alter table sameday.vehicle_logs add constraint vehicle_logs_skip_ck CHECK (((NOT skipped) OR (skip_reason IS NOT NULL)));

alter table sameday.admins add constraint admins_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.admins add constraint admins_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table sameday.alert_acks add constraint alert_acks_acked_by_fkey FOREIGN KEY (acked_by) REFERENCES auth.users(id) ON DELETE SET NULL;

alter table sameday.alert_acks add constraint alert_acks_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.calendar_exceptions add constraint calendar_exceptions_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.calendar_exceptions add constraint calendar_exceptions_route_id_fkey FOREIGN KEY (route_id) REFERENCES sameday.routes(id) ON DELETE CASCADE;

alter table sameday.clean_areas add constraint clean_areas_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.clean_checks add constraint clean_checks_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.clean_checks add constraint clean_checks_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES sameday.crew(id) ON DELETE SET NULL;

alter table sameday.clean_checks add constraint clean_checks_task_id_fkey FOREIGN KEY (task_id) REFERENCES sameday.clean_tasks(id) ON DELETE CASCADE;

alter table sameday.clean_roster add constraint clean_roster_area_id_fkey FOREIGN KEY (area_id) REFERENCES sameday.clean_areas(id) ON DELETE CASCADE;

alter table sameday.clean_roster add constraint clean_roster_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.clean_roster add constraint clean_roster_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES sameday.crew(id) ON DELETE CASCADE;

alter table sameday.clean_roster add constraint clean_roster_task_id_fkey FOREIGN KEY (task_id) REFERENCES sameday.clean_tasks(id) ON DELETE CASCADE;

alter table sameday.clean_tasks add constraint clean_tasks_area_id_fkey FOREIGN KEY (area_id) REFERENCES sameday.clean_areas(id) ON DELETE RESTRICT;

alter table sameday.clean_tasks add constraint clean_tasks_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.clean_tasks add constraint clean_tasks_equipment_id_fkey FOREIGN KEY (equipment_id) REFERENCES sameday.equipment(id) ON DELETE SET NULL;

alter table sameday.count_accounts add constraint count_accounts_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.count_entries add constraint count_entries_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.count_entries add constraint count_entries_item_id_fkey FOREIGN KEY (item_id) REFERENCES sameday.count_items(id) ON DELETE CASCADE;

alter table sameday.count_export_keys add constraint count_export_keys_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.count_items add constraint count_items_account_id_fkey FOREIGN KEY (account_id) REFERENCES sameday.count_accounts(id) ON DELETE CASCADE;

alter table sameday.count_items add constraint count_items_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.count_weeks add constraint count_weeks_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.crew add constraint crew_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.crew_login_attempts add constraint crew_login_attempts_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.crew_login_attempts add constraint crew_login_attempts_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES sameday.crew(id) ON DELETE CASCADE;

alter table sameday.crew_sessions add constraint crew_sessions_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES sameday.crew(id) ON DELETE CASCADE;

alter table sameday.customers add constraint customers_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.driver_login_attempts add constraint driver_login_attempts_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES sameday.drivers(id) ON DELETE CASCADE;

alter table sameday.driver_message_reads add constraint driver_message_reads_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES sameday.drivers(id) ON DELETE CASCADE;

alter table sameday.driver_message_reads add constraint driver_message_reads_message_id_fkey FOREIGN KEY (message_id) REFERENCES sameday.driver_messages(id) ON DELETE CASCADE;

alter table sameday.driver_messages add constraint driver_messages_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.driver_messages add constraint driver_messages_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

alter table sameday.driver_messages add constraint driver_messages_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES sameday.drivers(id) ON DELETE CASCADE;

alter table sameday.driver_sessions add constraint driver_sessions_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES sameday.drivers(id) ON DELETE CASCADE;

alter table sameday.drivers add constraint drivers_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.equipment add constraint equipment_area_id_fkey FOREIGN KEY (area_id) REFERENCES sameday.clean_areas(id) ON DELETE SET NULL;

alter table sameday.equipment add constraint equipment_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.import_batches add constraint import_batches_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.import_batches add constraint import_batches_imported_by_fkey FOREIGN KEY (imported_by) REFERENCES auth.users(id) ON DELETE SET NULL;

alter table sameday.invites add constraint invites_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.invites add constraint invites_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES auth.users(id) ON DELETE SET NULL;

alter table sameday.report_recipients add constraint report_recipients_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.report_sends add constraint report_sends_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.route_stops add constraint route_stops_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.route_stops add constraint route_stops_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES sameday.customers(id) ON DELETE RESTRICT;

alter table sameday.route_stops add constraint route_stops_route_id_fkey FOREIGN KEY (route_id) REFERENCES sameday.routes(id) ON DELETE CASCADE;

alter table sameday.routes add constraint routes_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.routes add constraint routes_default_driver_id_fkey FOREIGN KEY (default_driver_id) REFERENCES sameday.drivers(id) ON DELETE SET NULL;

alter table sameday.run_days add constraint run_days_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.run_days add constraint run_days_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES sameday.drivers(id) ON DELETE SET NULL;

alter table sameday.run_days add constraint run_days_route_id_fkey FOREIGN KEY (route_id) REFERENCES sameday.routes(id) ON DELETE RESTRICT;

alter table sameday.run_days add constraint run_days_vehicle_log_id_fkey FOREIGN KEY (vehicle_log_id) REFERENCES sameday.vehicle_logs(id) ON DELETE SET NULL;

alter table sameday.run_stops add constraint run_stops_assigned_driver_id_fkey FOREIGN KEY (assigned_driver_id) REFERENCES sameday.drivers(id) ON DELETE SET NULL;

alter table sameday.run_stops add constraint run_stops_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.run_stops add constraint run_stops_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES sameday.customers(id) ON DELETE SET NULL;

alter table sameday.run_stops add constraint run_stops_loaded_by_driver_id_fkey FOREIGN KEY (loaded_by_driver_id) REFERENCES sameday.drivers(id) ON DELETE SET NULL;

alter table sameday.run_stops add constraint run_stops_marked_by_driver_id_fkey FOREIGN KEY (marked_by_driver_id) REFERENCES sameday.drivers(id) ON DELETE SET NULL;

alter table sameday.run_stops add constraint run_stops_route_stop_id_fkey FOREIGN KEY (route_stop_id) REFERENCES sameday.route_stops(id) ON DELETE SET NULL;

alter table sameday.run_stops add constraint run_stops_run_day_id_fkey FOREIGN KEY (run_day_id) REFERENCES sameday.run_days(id) ON DELETE CASCADE;

alter table sameday.stop_events add constraint stop_events_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES sameday.drivers(id) ON DELETE SET NULL;

alter table sameday.stop_events add constraint stop_events_run_stop_id_fkey FOREIGN KEY (run_stop_id) REFERENCES sameday.run_stops(id) ON DELETE CASCADE;

alter table sameday.vehicle_check_items add constraint vehicle_check_items_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE CASCADE;

alter table sameday.vehicle_logs add constraint vehicle_logs_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

alter table sameday.vehicle_logs add constraint vehicle_logs_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES sameday.drivers(id) ON DELETE RESTRICT;

alter table sameday.vehicle_logs add constraint vehicle_logs_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES sameday.vehicles(id) ON DELETE RESTRICT;

alter table sameday.vehicles add constraint vehicles_business_id_fkey FOREIGN KEY (business_id) REFERENCES sameday.businesses(id) ON DELETE RESTRICT;

CREATE INDEX run_stops_cust_idx ON sameday.run_stops USING btree (customer_id) WHERE (customer_id IS NOT NULL);

CREATE INDEX customers_search_idx ON sameday.customers USING gin (to_tsvector('simple'::regconfig, ((((COALESCE(name, ''::text) || ' '::text) || COALESCE(address_line, ''::text)) || ' '::text) || COALESCE(suburb, ''::text))));

CREATE INDEX stop_events_stop_idx ON sameday.stop_events USING btree (run_stop_id, recorded_at DESC);

CREATE UNIQUE INDEX report_recipients_biz_email_uk ON sameday.report_recipients USING btree (business_id, lower(email));

CREATE INDEX clean_checks_open_problem_idx ON sameday.clean_checks USING btree (business_id) WHERE ((status = 'problem'::text) AND (resolved_at IS NULL));

CREATE INDEX vehicle_logs_lookup_idx ON sameday.vehicle_logs USING btree (vehicle_id, service_date);

CREATE UNIQUE INDEX customers_extref_uq ON sameday.customers USING btree (business_id, external_ref) WHERE (external_ref IS NOT NULL);

CREATE INDEX run_days_biz_date_idx ON sameday.run_days USING btree (business_id, service_date DESC);

CREATE INDEX clean_checks_done_on_idx ON sameday.clean_checks USING btree (business_id, done_on);

CREATE INDEX drivers_picker_idx ON sameday.drivers USING btree (business_id, sort_order) WHERE is_active;

CREATE INDEX run_days_driver_idx ON sameday.run_days USING btree (driver_id, service_date);

CREATE INDEX dla_recent_idx ON sameday.driver_login_attempts USING btree (driver_id, attempted_at DESC);

CREATE INDEX alert_acks_live_idx ON sameday.alert_acks USING btree (business_id, snooze_until);

CREATE UNIQUE INDEX crew_eh_uq ON sameday.crew USING btree (business_id, eh_employee_id) WHERE (eh_employee_id IS NOT NULL);

CREATE INDEX vehicles_active_idx ON sameday.vehicles USING btree (business_id, label) WHERE is_active;

CREATE UNIQUE INDEX drivers_name_uq ON sameday.drivers USING btree (business_id, lower(display_name)) WHERE is_active;

CREATE INDEX customers_live_idx ON sameday.customers USING btree (business_id, lower(name)) WHERE (archived_at IS NULL);

CREATE UNIQUE INDEX calendar_exceptions_uq ON sameday.calendar_exceptions USING btree (business_id, COALESCE(route_id, '00000000-0000-0000-0000-000000000000'::uuid), exception_date);

CREATE INDEX driver_sessions_live_idx ON sameday.driver_sessions USING btree (driver_id) WHERE (revoked_at IS NULL);

CREATE INDEX crew_login_attempts_idx ON sameday.crew_login_attempts USING btree (crew_id, attempted_at);

CREATE UNIQUE INDEX run_stops_template_uq ON sameday.run_stops USING btree (run_day_id, route_stop_id) WHERE (route_stop_id IS NOT NULL);

CREATE INDEX vehicle_logs_driver_idx ON sameday.vehicle_logs USING btree (driver_id, service_date);

CREATE INDEX route_stops_cust_idx ON sameday.route_stops USING btree (customer_id) WHERE (customer_id IS NOT NULL);

CREATE INDEX vehicle_logs_open_idx ON sameday.vehicle_logs USING btree (business_id, service_date DESC);

CREATE INDEX route_stops_gen_idx ON sameday.route_stops USING btree (route_id, weekday, active_from, active_to);

CREATE INDEX run_stops_loaded_idx ON sameday.run_stops USING btree (run_day_id) WHERE (loaded_at IS NOT NULL);

CREATE UNIQUE INDEX crew_name_uq ON sameday.crew USING btree (business_id, lower(display_name)) WHERE is_active;

CREATE INDEX run_stops_driver_idx ON sameday.run_stops USING btree (assigned_driver_id) WHERE (assigned_driver_id IS NOT NULL);

CREATE INDEX run_stops_open_idx ON sameday.run_stops USING btree (run_day_id) WHERE (status = 'pending'::text);

CREATE INDEX run_stops_day_seq_idx ON sameday.run_stops USING btree (run_day_id, seq);

CREATE UNIQUE INDEX routes_name_uq ON sameday.routes USING btree (business_id, lower(name));

CREATE UNIQUE INDEX vehicles_rego_uq ON sameday.vehicles USING btree (business_id, upper(rego)) WHERE is_active;

CREATE UNIQUE INDEX stop_events_client_uq ON sameday.stop_events USING btree (client_event_id);

CREATE UNIQUE INDEX run_days_uq ON sameday.run_days USING btree (route_id, service_date);

CREATE INDEX crew_sessions_crew_idx ON sameday.crew_sessions USING btree (crew_id);

CREATE INDEX count_entries_date_ix ON sameday.count_entries USING btree (business_id, count_date);

CREATE INDEX clean_tasks_area_idx ON sameday.clean_tasks USING btree (area_id) WHERE is_active;

CREATE UNIQUE INDEX alert_acks_key_uq ON sameday.alert_acks USING btree (business_id, alert_key);

CREATE UNIQUE INDEX route_stops_uq ON sameday.route_stops USING btree (route_id, weekday, customer_id, visit_no, active_from) WHERE (customer_id IS NOT NULL);

CREATE INDEX driver_messages_live_idx ON sameday.driver_messages USING btree (business_id, created_at DESC);

CREATE OR REPLACE FUNCTION sameday._clean_day(p_biz uuid, p_d date, p_crew uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  with t as (
    select t.*, a.name as area_name, a.seq as area_seq, e.name as equipment_name,
           sameday.clean_assignee(p_biz, t.area_id, t.id, p_d) as assignee,
           sameday.clean_period_start(t.frequency, p_d) as pkey
      from sameday.clean_tasks t
      join sameday.clean_areas a on a.id = t.area_id and a.is_active
      left join sameday.equipment e on e.id = t.equipment_id
     where t.business_id = p_biz and t.is_active and t.done_by = 'staff'
       and sameday.clean_task_showing(t.frequency, t.weekdays, t.due_weekday, t.due_day, p_d)
  ), j as (
    select t.*, c.display_name as assignee_name, k.id as check_id, k.status, k.note,
           k.done_at, k.done_name, k.crew_id as done_crew, k.done_on
      from t
      left join sameday.crew c on c.id = t.assignee
      left join sameday.clean_checks k on k.task_id = t.id and k.period_key = t.pkey
     where p_crew is null or t.assignee = p_crew
  )
  select coalesce(jsonb_agg(x.area order by x.area_seq, x.area_name), '[]'::jsonb) from (
    select j.area_id, j.area_name, j.area_seq,
      jsonb_build_object(
        'area_id', j.area_id, 'area', j.area_name,
        'assignees', (select coalesce(jsonb_agg(distinct j2.assignee_name), '[]'::jsonb)
                        from j j2 where j2.area_id = j.area_id and j2.assignee_name is not null),
        'tasks', jsonb_agg(jsonb_build_object(
          'id', j.id, 'title', j.title, 'detail', j.detail, 'frequency', j.frequency,
          'equipment', j.equipment_name, 'period_key', j.pkey,
          'assignee_id', j.assignee, 'assignee', j.assignee_name,
          'check_id', j.check_id, 'status', j.status, 'note', j.note,
          'done_at', j.done_at, 'done_on', j.done_on, 'done_name', j.done_name,
          'done_crew', j.done_crew)
          order by case j.frequency when 'daily' then 1 when 'weekly' then 2 when 'monthly' then 3 else 4 end,
                   j.seq, j.title)) as area
      from j group by j.area_id, j.area_name, j.area_seq
  ) x;
$function$;

CREATE OR REPLACE FUNCTION sameday._count_key_business(p_key text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select business_id from sameday.count_export_keys
   where key_hash = extensions.digest(p_key, 'sha256') and is_active;
$function$;

CREATE OR REPLACE FUNCTION sameday._count_monday(p_date date)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select p_date - (extract(isodow from p_date)::int - 1);
$function$;

CREATE OR REPLACE FUNCTION sameday._count_staff_name(p_by text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select coalesce(a.full_name, u.email)
         || case when nullif(trim(p_by), '') is not null and a.role = 'factory'
                 then ' (' || left(trim(p_by), 40) || ')' else '' end
    from sameday.admins a join auth.users u on u.id = a.user_id
   where a.user_id = auth.uid() limit 1;
$function$;

CREATE OR REPLACE FUNCTION sameday._office_name()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select coalesce(a.full_name, u.email) from sameday.admins a join auth.users u on u.id = a.user_id
   where a.user_id = auth.uid() limit 1;
$function$;

CREATE OR REPLACE FUNCTION sameday.ack_alert(p_business_id uuid, p_alert_key text, p_context text, p_note text DEFAULT NULL::text, p_days integer DEFAULT 7)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
begin
  if not sameday.is_staff(p_business_id) then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  insert into sameday.alert_acks (business_id, alert_key, context, note, acked_by, snooze_until)
  values (p_business_id, p_alert_key, p_context, nullif(btrim(coalesce(p_note,'')), ''),
          auth.uid(), now() + make_interval(days => greatest(1, least(90, coalesce(p_days, 7)))))
  on conflict (business_id, alert_key) do update
    set context = excluded.context, note = excluded.note,
        acked_by = excluded.acked_by, acked_at = now(),
        snooze_until = excluded.snooze_until;
end $function$;

CREATE OR REPLACE FUNCTION sameday.admin_create_crew(p_business_slug text, p_display_name text, p_phone text DEFAULT NULL::text, p_pin text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_id uuid; v_pin text := nullif(btrim(coalesce(p_pin, '')), '');
begin
  select id into v_biz from sameday.businesses where slug = p_business_slug;
  if v_biz is null or not sameday.is_admin(v_biz) then raise exception 'Only owners and admins can add staff.' using errcode = '42501'; end if;
  if coalesce(btrim(p_display_name), '') = '' then raise exception 'They need a name.' using errcode = 'P0001'; end if;
  if v_pin is not null and v_pin !~ '^[0-9]{4}$' then raise exception 'A PIN must be exactly four digits.' using errcode = 'P0001'; end if;
  insert into sameday.crew (business_id, display_name, phone, pin_hash, sort_order)
  values (v_biz, btrim(p_display_name), nullif(btrim(coalesce(p_phone, '')), ''),
          case when v_pin is null then null else crypt(v_pin, gen_salt('bf', 10)) end,
          coalesce((select max(sort_order) + 10 from sameday.crew where business_id = v_biz), 10))
  returning id into v_id;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION sameday.admin_create_driver(p_business_id uuid, p_display_name text, p_phone text DEFAULT NULL::text, p_pin text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_id uuid; v_pin text;
begin
  if not sameday.is_admin(p_business_id) then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  if coalesce(btrim(p_display_name), '') = '' then
    raise exception 'A driver needs a name.' using errcode = 'P0001';
  end if;

  v_pin := nullif(btrim(coalesce(p_pin, '')), '');
  if v_pin is null and p_phone is not null then
    v_pin := nullif(right(regexp_replace(p_phone, '[^0-9]', '', 'g'), 4), '');
  end if;
  if v_pin is not null and v_pin !~ '^[0-9]{4}$' then
    raise exception 'A PIN must be exactly four digits.' using errcode = 'P0001';
  end if;

  insert into sameday.drivers (business_id, display_name, phone, pin_hash, sort_order)
  values (p_business_id, btrim(p_display_name), nullif(btrim(coalesce(p_phone,'')), ''),
          case when v_pin is null then null else crypt(v_pin, gen_salt('bf', 10)) end,
          coalesce((select max(sort_order) + 10 from sameday.drivers where business_id = p_business_id), 10))
  returning id into v_id;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION sameday.admin_crew_list(p_business_slug text)
 RETURNS TABLE(id uuid, display_name text, phone text, is_active boolean, has_pin boolean, locked_until timestamp with time zone, last_seen timestamp with time zone, sort_order integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid;
begin
  select b.id into v_biz from sameday.businesses b where b.slug = p_business_slug;
  if v_biz is null or not sameday.is_staff(v_biz) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  return query
    select c.id, c.display_name, c.phone, c.is_active, c.pin_hash is not null, c.locked_until,
           (select max(s.last_seen_at) from sameday.crew_sessions s where s.crew_id = c.id), c.sort_order
      from sameday.crew c where c.business_id = v_biz
     order by c.is_active desc, c.sort_order, c.display_name;
end $function$;

CREATE OR REPLACE FUNCTION sameday.admin_driver_sessions(p_business_id uuid)
 RETURNS TABLE(driver_id uuid, live integer, last_seen timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select s.driver_id, count(*)::int, max(s.last_seen_at)
    from sameday.driver_sessions s
    join sameday.drivers d on d.id = s.driver_id
   where d.business_id = p_business_id
     and s.revoked_at is null and s.expires_at > now()
     and sameday.is_admin(p_business_id)
   group by s.driver_id;
$function$;

CREATE OR REPLACE FUNCTION sameday.admin_list_people()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', a.user_id, 'email', u.email, 'role', a.role,
           'confirmed', u.email_confirmed_at is not null,
           'last_sign_in', u.last_sign_in_at) order by a.role, u.email), '[]'::jsonb)
    from sameday.admins a
    join auth.users u on u.id = a.user_id
   where sameday.is_admin(a.business_id);
$function$;

CREATE OR REPLACE FUNCTION sameday.admin_message_status(p_business_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]'::jsonb)
    from (
      select jsonb_build_object(
        'id', m.id, 'body', m.body, 'created_at', m.created_at,
        'to', coalesce(d.display_name, 'Everyone'),
        'expires_at', m.expires_at,
        'seen', coalesce((select jsonb_agg(jsonb_build_object(
                    'driver', dd.display_name, 'read_at', r.read_at, 'reply', r.reply)
                    order by r.read_at)
                  from sameday.driver_message_reads r
                  join sameday.drivers dd on dd.id = r.driver_id
                 where r.message_id = m.id), '[]'::jsonb)) as x
        from sameday.driver_messages m
        left join sameday.drivers d on d.id = m.driver_id
       where m.business_id = p_business_id
         and sameday.is_staff(p_business_id)
       order by m.created_at desc
       limit 40) q;
$function$;

CREATE OR REPLACE FUNCTION sameday.admin_remove_route_stop(p_route_stop_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_from date; v_used boolean;
begin
  select business_id, active_from into v_biz, v_from
    from sameday.route_stops where id = p_route_stop_id;
  if v_biz is null then
    raise exception 'That stop is already gone.' using errcode = 'P0001';
  end if;
  if not sameday.is_admin(v_biz) then
    raise exception 'not authorised' using errcode = '42501';
  end if;

  select exists (select 1 from sameday.run_stops where route_stop_id = p_route_stop_id)
    into v_used;

  if not v_used then
    delete from sameday.route_stops where id = p_route_stop_id;
    return 'deleted';
  end if;

  update sameday.route_stops
     set active_to = greatest(v_from, (current_date - 1))
   where id = p_route_stop_id;
  return 'ended';
end $function$;

CREATE OR REPLACE FUNCTION sameday.admin_revoke_driver_sessions(p_driver_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_n int;
begin
  select business_id into v_biz from drivers where id = p_driver_id;
  if v_biz is null or not sameday.is_admin(v_biz) then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  update driver_sessions set revoked_at = now()
   where driver_id = p_driver_id and revoked_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION sameday.admin_set_crew_pin(p_crew_id uuid, p_pin text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid;
begin
  select business_id into v_biz from sameday.crew where id = p_crew_id;
  if v_biz is null or not sameday.is_admin(v_biz) then raise exception 'Only owners and admins can set PINs.' using errcode = '42501'; end if;
  if p_pin !~ '^[0-9]{4}$' then raise exception 'A PIN must be exactly four digits.' using errcode = 'P0001'; end if;
  update sameday.crew set pin_hash = crypt(p_pin, gen_salt('bf', 10)), locked_until = null where id = p_crew_id;
  delete from sameday.crew_login_attempts where crew_id = p_crew_id and not succeeded;
  update sameday.crew_sessions set revoked_at = now() where crew_id = p_crew_id and revoked_at is null;
end $function$;

CREATE OR REPLACE FUNCTION sameday.admin_set_driver_pin(p_driver_id uuid, p_pin text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid;
begin
  select business_id into v_biz from drivers where id = p_driver_id;
  if v_biz is null then
    raise exception 'driver % not found', p_driver_id using errcode = 'P0001';
  end if;
  if not sameday.is_admin(v_biz) then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  if p_pin !~ '^[0-9]{4}$' then
    raise exception 'PIN must be exactly four digits' using errcode = 'P0001';
  end if;

  update drivers
     set pin_hash = crypt(p_pin, gen_salt('bf', 10)),
         locked_until = null
   where id = p_driver_id;

  delete from driver_login_attempts
   where driver_id = p_driver_id and not succeeded
     and attempted_at > now() - interval '24 hours';

  -- a reset invalidates existing sessions: a lost phone is the usual reason
  update driver_sessions set revoked_at = now()
   where driver_id = p_driver_id and revoked_at is null;
end $function$;

CREATE OR REPLACE FUNCTION sameday.admin_set_role(p_user_id uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid;
begin
  select id into v_biz from sameday.businesses where slug = 'mdc';
  if not exists (select 1 from sameday.admins a
                  where a.user_id = auth.uid() and a.business_id = v_biz
                    and a.role = 'owner') then
    raise exception 'Only an owner can change access levels.' using errcode = '42501';
  end if;
  if p_role not in ('owner','admin','staff','factory') then
    raise exception 'Unknown access level.' using errcode = 'P0001';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot change your own access level.' using errcode = 'P0001';
  end if;
  update sameday.admins set role = p_role where user_id = p_user_id and business_id = v_biz;
end $function$;

CREATE OR REPLACE FUNCTION sameday.admin_update_crew(p_crew_id uuid, p_display_name text, p_phone text, p_is_active boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid;
begin
  select business_id into v_biz from sameday.crew where id = p_crew_id;
  if v_biz is null or not sameday.is_admin(v_biz) then raise exception 'Only owners and admins can change staff.' using errcode = '42501'; end if;
  if coalesce(btrim(p_display_name), '') = '' then raise exception 'They need a name.' using errcode = 'P0001'; end if;
  update sameday.crew set display_name = btrim(p_display_name),
         phone = nullif(btrim(coalesce(p_phone, '')), ''), is_active = p_is_active,
         locked_until = case when p_is_active then locked_until else null end
   where id = p_crew_id;
  if not p_is_active then
    update sameday.crew_sessions set revoked_at = now() where crew_id = p_crew_id and revoked_at is null;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION sameday.apply_invite(p_email text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_inv record; u record;
begin
  select * into v_inv from sameday.invites where lower(email) = lower(p_email);
  if v_inv.email is null then return 'no invite for that address'; end if;
  if not sameday.is_admin(v_inv.business_id) then
    raise exception 'not authorised' using errcode = '42501';
  end if;

  select * into u from auth.users where lower(email) = lower(p_email);
  if u.id is null then return 'invited — they have not signed up yet'; end if;

  insert into sameday.admins (user_id, business_id, full_name, role)
  values (u.id, v_inv.business_id, coalesce(v_inv.full_name, split_part(p_email,'@',1)), v_inv.role)
  on conflict (user_id, business_id) do update set role = excluded.role;
  update sameday.invites set accepted_at = now() where lower(email) = lower(p_email);
  return 'access granted as ' || v_inv.role;
end $function$;

CREATE OR REPLACE FUNCTION sameday.biz_today(p_business_id uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select (now() at time zone b.timezone)::date from sameday.businesses b where b.id = p_business_id;
$function$;

CREATE OR REPLACE FUNCTION sameday.can_count(p_business_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select exists (
    select 1 from sameday.admins a
     where a.user_id = auth.uid()
       and (p_business_id is null or a.business_id = p_business_id));
$function$;

CREATE OR REPLACE FUNCTION sameday.claim_report_send(p_business_slug text, p_date date, p_kind text DEFAULT 'daily'::text, p_stale_after interval DEFAULT '00:10:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_row sameday.report_sends;
begin
  select id into v_biz from sameday.businesses where slug = p_business_slug and is_active;
  if v_biz is null then raise exception 'No such business: %', p_business_slug; end if;

  insert into sameday.report_sends as rs (business_id, kind, service_date)
  values (v_biz, p_kind, p_date)
  on conflict (business_id, kind, service_date) do update
     set claimed_at = now(), attempts = rs.attempts + 1
   where rs.sent_at is null
     and rs.claimed_at < now() - p_stale_after
  returning rs.* into v_row;

  if v_row.id is not null then
    return jsonb_build_object('claimed', true, 'attempts', v_row.attempts);
  end if;

  select * into v_row from sameday.report_sends
   where business_id = v_biz and kind = p_kind and service_date = p_date;

  return jsonb_build_object(
    'claimed',    false,
    'sent_at',    v_row.sent_at,
    'claimed_at', v_row.claimed_at,
    'attempts',   v_row.attempts,
    'reason',     case when v_row.sent_at is not null
                       then 'already sent' else 'another attempt is mid-send' end);
end $function$;

CREATE OR REPLACE FUNCTION sameday.clean_assignee(p_biz uuid, p_area uuid, p_task uuid, p_d date)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select r.crew_id from sameday.clean_roster r
   where r.business_id = p_biz and r.area_id = p_area
     and (r.task_id = p_task or r.task_id is null)
     and ((r.period = 'week'  and r.period_start = sameday.clean_period_start('weekly', p_d))
       or (r.period = 'month' and r.period_start = sameday.clean_period_start('monthly', p_d)))
   order by (r.task_id is null), (r.period = 'month')
   limit 1;
$function$;

CREATE OR REPLACE FUNCTION sameday.clean_board(p_business_slug text, p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_d date;
begin
  select id into v_biz from sameday.businesses where slug = p_business_slug and is_active;
  if v_biz is null or not sameday.is_staff(v_biz) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  v_d := coalesce(p_date, sameday.biz_today(v_biz));
  return jsonb_build_object('date', v_d, 'today', sameday.biz_today(v_biz),
    'areas', sameday._clean_day(v_biz, v_d, null),
    'problems', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', k.id, 'task', t.title, 'area', a.name, 'equipment', e.name, 'note', k.note,
        'done_on', k.done_on, 'done_name', k.done_name) order by k.done_at desc), '[]'::jsonb)
       from sameday.clean_checks k join sameday.clean_tasks t on t.id = k.task_id
       join sameday.clean_areas a on a.id = t.area_id left join sameday.equipment e on e.id = t.equipment_id
      where k.business_id = v_biz and k.status = 'problem' and k.resolved_at is null));
end $function$;

CREATE OR REPLACE FUNCTION sameday.clean_maintenance(p_business_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_d date;
begin
  select id into v_biz from sameday.businesses where slug = p_business_slug and is_active;
  if v_biz is null or not sameday.is_staff(v_biz) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  v_d := sameday.biz_today(v_biz);
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'name', e.name, 'make', e.make, 'model', e.model, 'serial_no', e.serial_no,
      'location', e.location, 'installed_on', e.installed_on, 'area_id', e.area_id, 'area', a.name,
      'provider_name', e.provider_name, 'provider_contact', e.provider_contact,
      'provider_phone', e.provider_phone, 'provider_email', e.provider_email, 'notes', e.notes,
      'tasks', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', t.id, 'title', t.title, 'detail', t.detail, 'frequency', t.frequency,
          'done_by', t.done_by,
          'period_start', sameday.clean_period_start(t.frequency, v_d),
          'this_period', (select jsonb_build_object('id', k.id, 'status', k.status, 'done_on', k.done_on,
                                   'done_name', k.done_name, 'note', k.note)
                            from sameday.clean_checks k
                           where k.task_id = t.id and k.period_key = sameday.clean_period_start(t.frequency, v_d)),
          'last', (select jsonb_build_object('done_on', k.done_on, 'done_name', k.done_name,
                             'status', k.status, 'note', k.note)
                     from sameday.clean_checks k where k.task_id = t.id order by k.done_on desc, k.done_at desc limit 1),
          'history', (select coalesce(jsonb_agg(h order by h.done_on desc), '[]'::jsonb) from (
                        select k.done_on, k.status, k.note, k.done_name from sameday.clean_checks k
                         where k.task_id = t.id order by k.done_on desc limit 8) h)
        ) order by t.done_by desc, case t.frequency when 'daily' then 1 when 'weekly' then 2
                    when 'monthly' then 3 when 'quarterly' then 4 when 'half_yearly' then 5 else 6 end, t.seq), '[]'::jsonb)
        from sameday.clean_tasks t where t.equipment_id = e.id and t.is_active)
    ) order by a.seq nulls last, e.seq, e.name), '[]'::jsonb)
    from sameday.equipment e left join sameday.clean_areas a on a.id = e.area_id
   where e.business_id = v_biz and e.is_active);
end $function$;

CREATE OR REPLACE FUNCTION sameday.clean_office_check(p_task_id uuid, p_done_on date, p_status text DEFAULT 'done'::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare t sameday.clean_tasks%rowtype;
begin
  select * into t from sameday.clean_tasks where id = p_task_id;
  if t.id is null or not sameday.is_staff(t.business_id) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if p_status not in ('done','problem') then raise exception 'Unknown status' using errcode = 'P0001'; end if;
  if p_done_on > sameday.biz_today(t.business_id) then raise exception 'That day has not happened yet.' using errcode = 'P0001'; end if;
  insert into sameday.clean_checks (business_id, task_id, period_key, done_on, status, note, done_by_user, done_name)
  values (t.business_id, t.id, sameday.clean_period_start(t.frequency, p_done_on), p_done_on, p_status,
          nullif(btrim(p_note), ''), auth.uid(), sameday._office_name())
  on conflict (task_id, period_key) do update
    set status = excluded.status, note = excluded.note, done_on = excluded.done_on,
        crew_id = null, done_by_user = excluded.done_by_user, done_name = excluded.done_name,
        done_at = now(), resolved_at = null, resolved_name = null, resolved_note = null;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION sameday.clean_office_uncheck(p_check_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid;
begin
  select business_id into v_biz from sameday.clean_checks where id = p_check_id;
  if v_biz is null or not sameday.is_staff(v_biz) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  delete from sameday.clean_checks where id = p_check_id;
end $function$;

CREATE OR REPLACE FUNCTION sameday.clean_period_next(p_freq text, p_start date)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select (p_start + case p_freq
    when 'daily'       then interval '1 day'
    when 'weekly'      then interval '7 days'
    when 'monthly'     then interval '1 month'
    when 'quarterly'   then interval '3 months'
    when 'half_yearly' then interval '6 months'
    when 'yearly'      then interval '1 year' end)::date;
$function$;

CREATE OR REPLACE FUNCTION sameday.clean_period_start(p_freq text, p_d date)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select case p_freq
    when 'daily'       then p_d
    when 'weekly'      then p_d - (extract(isodow from p_d)::int - 1)
    when 'monthly'     then date_trunc('month', p_d)::date
    when 'quarterly'   then date_trunc('quarter', p_d)::date
    when 'half_yearly' then make_date(extract(year from p_d)::int,
                              case when extract(month from p_d) <= 6 then 1 else 7 end, 1)
    when 'yearly'      then date_trunc('year', p_d)::date
  end;
$function$;

CREATE OR REPLACE FUNCTION sameday.clean_resolve(p_check_id uuid, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid;
begin
  select business_id into v_biz from sameday.clean_checks where id = p_check_id;
  if v_biz is null or not sameday.is_staff(v_biz) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  update sameday.clean_checks set resolved_at = now(), resolved_name = sameday._office_name(),
         resolved_note = nullif(btrim(p_note), '') where id = p_check_id;
end $function$;

CREATE OR REPLACE FUNCTION sameday.clean_roster_set(p_area_id uuid, p_task_id uuid, p_period text, p_period_start date, p_crew_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_start date;
begin
  select business_id into v_biz from sameday.clean_areas where id = p_area_id;
  if v_biz is null or not sameday.is_staff(v_biz) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if p_period not in ('week','month') then raise exception 'Unknown period' using errcode = 'P0001'; end if;
  v_start := sameday.clean_period_start(case p_period when 'week' then 'weekly' else 'monthly' end, p_period_start);
  delete from sameday.clean_roster
   where business_id = v_biz and area_id = p_area_id and task_id is not distinct from p_task_id
     and period = p_period and period_start = v_start;
  if p_crew_id is not null then
    if not exists (select 1 from sameday.crew where id = p_crew_id and business_id = v_biz and is_active) then
      raise exception 'Unknown person' using errcode = 'P0001';
    end if;
    insert into sameday.clean_roster (business_id, area_id, task_id, period, period_start, crew_id, updated_by)
    values (v_biz, p_area_id, p_task_id, p_period, v_start, p_crew_id, sameday._office_name());
  end if;
end $function$;

CREATE OR REPLACE FUNCTION sameday.clean_task_showing(p_freq text, p_weekdays smallint[], p_due_weekday smallint, p_due_day smallint, p_d date)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select case p_freq
    when 'daily'   then extract(isodow from p_d)::smallint = any(p_weekdays)
    when 'weekly'  then extract(isodow from p_d)::int >= p_due_weekday
    when 'monthly' then extract(day from p_d)::int >= least(p_due_day,
                          extract(day from (date_trunc('month', p_d) + interval '1 month - 1 day'))::int)
    else true end;
$function$;

CREATE OR REPLACE FUNCTION sameday.counts_export(p_key text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid := _count_key_business(p_key);
begin
  if v_biz is null then raise exception 'Not allowed.'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Bad date range.'; end if;
  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'accounts', coalesce((select jsonb_agg(jsonb_build_object(
        'slug', a.slug, 'name', a.name, 'cadence', a.cadence, 'is_active', a.is_active,
        'items', coalesce((select jsonb_agg(jsonb_build_object('slug', i.slug, 'label', i.label,
                   'is_active', i.is_active) order by i.seq)
                   from count_items i where i.account_id = a.id), '[]'::jsonb))
        order by a.seq)
      from count_accounts a where a.business_id = v_biz), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'account', a.slug, 'item', i.slug, 'date', e.count_date, 'qty', e.qty)
        order by e.count_date, a.seq, i.seq)
      from count_entries e join count_items i on i.id = e.item_id
      join count_accounts a on a.id = i.account_id
      where e.business_id = v_biz and e.count_date between p_from and p_to), '[]'::jsonb),
    'weeks', coalesce((select jsonb_agg(jsonb_build_object(
        'week_start', w.week_start, 'finished_at', w.finished_at, 'finished_by', w.finished_name,
        'collected_at', w.collected_at, 'collected_note', w.collected_note) order by w.week_start)
      from count_weeks w where w.business_id = v_biz
       and w.week_start between _count_monday(p_from) and p_to), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION sameday.counts_finish_week(p_business_slug text, p_week_start date, p_by text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare
  v_biz uuid; v_tz text; v_today date; v_mon date := _count_monday(p_week_start);
begin
  select id, timezone into v_biz, v_tz from businesses where slug = p_business_slug and is_active;
  if v_biz is null or not sameday.can_count(v_biz) then raise exception 'Not allowed.'; end if;
  v_today := (now() at time zone v_tz)::date;
  if v_today < v_mon + 4 then raise exception 'That week is not over yet.'; end if;

  insert into count_weeks (business_id, week_start, finished_at, finished_by, finished_name)
  values (v_biz, v_mon, now(), auth.uid(), _count_staff_name(p_by))
  on conflict (business_id, week_start) do update
    set finished_at = coalesce(count_weeks.finished_at, now()),
        finished_by = coalesce(count_weeks.finished_by, excluded.finished_by),
        finished_name = coalesce(count_weeks.finished_name, excluded.finished_name);
  return jsonb_build_object('ok', true, 'week_start', v_mon);
end $function$;

CREATE OR REPLACE FUNCTION sameday.counts_mark_collected(p_key text, p_week_start date, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid := _count_key_business(p_key); v_n int;
begin
  if v_biz is null then raise exception 'Not allowed.'; end if;
  update count_weeks set collected_at = now(), collected_note = left(p_note, 2000)
   where business_id = v_biz and week_start = _count_monday(p_week_start)
     and finished_at is not null and collected_at is null;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', v_n = 1);
end $function$;

CREATE OR REPLACE FUNCTION sameday.counts_reopen_week(p_business_slug text, p_week_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_week sameday.count_weeks%rowtype;
begin
  select id into v_biz from businesses where slug = p_business_slug and is_active;
  if v_biz is null or not sameday.can_count(v_biz) then raise exception 'Not allowed.'; end if;
  select * into v_week from count_weeks
   where business_id = v_biz and week_start = _count_monday(p_week_start);
  if v_week.collected_at is not null then
    raise exception 'That week has already gone to accounts. Ask them to change the invoice.';
  end if;
  update count_weeks set finished_at = null, finished_by = null, finished_name = null
   where id = v_week.id;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION sameday.counts_save(p_item_id uuid, p_date date, p_qty integer, p_by text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare
  v_biz   uuid;
  v_tz    text;
  v_today date;
  v_week  sameday.count_weeks%rowtype;
begin
  select i.business_id into v_biz
    from count_items i join count_accounts a on a.id = i.account_id
   where i.id = p_item_id and i.is_active and a.is_active;
  if v_biz is null then raise exception 'That item is not on the count sheet.'; end if;
  if not sameday.can_count(v_biz) then raise exception 'Not allowed.'; end if;

  select timezone into v_tz from businesses where id = v_biz;
  v_today := (now() at time zone v_tz)::date;
  if p_date > v_today then raise exception 'That day has not happened yet.'; end if;
  if p_date < v_today - 120 then raise exception 'That day is too far back to change here.'; end if;

  select * into v_week from count_weeks
   where business_id = v_biz and week_start = _count_monday(p_date);
  if v_week.collected_at is not null then
    raise exception 'That week has already gone to accounts. Ask them to change the invoice.';
  end if;
  if v_week.finished_at is not null then
    raise exception 'That week is marked finished. Reopen it first.';
  end if;

  if p_qty is null then
    delete from count_entries where business_id = v_biz and item_id = p_item_id and count_date = p_date;
  else
    insert into count_entries (business_id, item_id, count_date, qty, entered_by, entered_name)
    values (v_biz, p_item_id, p_date, p_qty, auth.uid(), _count_staff_name(p_by))
    on conflict (business_id, item_id, count_date) do update
      set qty = excluded.qty, entered_by = excluded.entered_by,
          entered_name = excluded.entered_name, updated_at = now();
  end if;
  return jsonb_build_object('ok', true, 'qty', p_qty);
end $function$;

CREATE OR REPLACE FUNCTION sameday.crew_check(p_token text, p_task_id uuid, p_status text DEFAULT 'done'::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_crew uuid := sameday.crew_from_token(p_token); v_biz uuid; v_name text; v_d date;
        t sameday.clean_tasks%rowtype;
begin
  select c.business_id, c.display_name into v_biz, v_name from sameday.crew c where c.id = v_crew;
  select * into t from sameday.clean_tasks where id = p_task_id and business_id = v_biz and is_active;
  if t.id is null then raise exception 'That job is not on the list any more.' using errcode = 'P0001'; end if;
  if p_status not in ('done','problem') then raise exception 'Unknown status' using errcode = 'P0001'; end if;
  if p_status = 'problem' and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say what the problem is.' using errcode = 'P0001';
  end if;
  v_d := sameday.biz_today(v_biz);
  if not sameday.clean_task_showing(t.frequency, t.weekdays, t.due_weekday, t.due_day, v_d) then
    raise exception 'That job is not due today.' using errcode = 'P0001';
  end if;
  insert into sameday.clean_checks (business_id, task_id, period_key, done_on, status, note, crew_id, done_name)
  values (v_biz, t.id, sameday.clean_period_start(t.frequency, v_d), v_d, p_status,
          nullif(btrim(p_note), ''), v_crew, v_name)
  on conflict (task_id, period_key) do update
    set status = excluded.status, note = excluded.note, crew_id = excluded.crew_id,
        done_by_user = null, done_name = excluded.done_name, done_on = excluded.done_on,
        done_at = now(), resolved_at = null, resolved_name = null, resolved_note = null;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION sameday.crew_from_token(p_token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v uuid;
begin
  update sameday.crew_sessions s set last_seen_at = now()
   where s.token_hash = digest(p_token, 'sha256')
     and s.revoked_at is null and s.expires_at > now()
  returning s.crew_id into v;
  if v is null or not exists (select 1 from sameday.crew c where c.id = v and c.is_active) then
    raise exception 'Session expired. Sign in again.' using errcode = '28000';
  end if;
  return v;
end $function$;

CREATE OR REPLACE FUNCTION sameday.crew_login(p_business_slug text, p_crew_id uuid, p_pin text, p_user_agent text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_hash text; v_locked timestamptz; v_name text; v_found boolean;
        v_token text; v_fails int; v_mins int;
begin
  select b.id into v_biz from sameday.businesses b where b.slug = p_business_slug and b.is_active;
  if v_biz is null then raise exception 'Unknown business' using errcode = 'P0001'; end if;

  select true, c.pin_hash, c.locked_until, c.display_name into v_found, v_hash, v_locked, v_name
    from sameday.crew c where c.id = p_crew_id and c.business_id = v_biz and c.is_active;
  if not coalesce(v_found, false) then raise exception 'Unknown name' using errcode = 'P0001'; end if;
  if v_hash is null then
    return jsonb_build_object('ok', false, 'message', 'No PIN set for you yet. Ask the office.');
  end if;
  if v_locked is not null and v_locked > now() then
    v_mins := greatest(1, ceil(extract(epoch from v_locked - now()) / 60))::int;
    return jsonb_build_object('ok', false, 'locked', true,
      'message', format('Too many wrong PINs. Try again in %s minute%s.', v_mins,
                        case when v_mins = 1 then '' else 's' end));
  end if;

  if v_hash <> crypt(p_pin, v_hash) then
    insert into sameday.crew_login_attempts (crew_id, business_id, succeeded) values (p_crew_id, v_biz, false);
    select count(*) into v_fails from sameday.crew_login_attempts a
     where a.crew_id = p_crew_id and not a.succeeded
       and a.attempted_at > now() - interval '15 minutes'
       and a.attempted_at > coalesce((select max(s.attempted_at) from sameday.crew_login_attempts s
                                       where s.crew_id = p_crew_id and s.succeeded), '-infinity');
    if v_fails >= 5 then
      update sameday.crew set locked_until = now() + interval '15 minutes' where id = p_crew_id;
      return jsonb_build_object('ok', false, 'locked', true,
        'message', 'Too many wrong PINs. Try again in 15 minutes.');
    end if;
    return jsonb_build_object('ok', false,
      'message', format('That PIN is not right. %s tr%s left before it locks.', 5 - v_fails,
                        case when 5 - v_fails = 1 then 'y' else 'ies' end));
  end if;

  insert into sameday.crew_login_attempts (crew_id, business_id, succeeded) values (p_crew_id, v_biz, true);
  update sameday.crew set locked_until = null where id = p_crew_id;
  v_token := encode(extensions.gen_random_bytes(32), 'base64');
  v_token := replace(replace(replace(v_token, '+', '-'), '/', '_'), '=', '');
  insert into sameday.crew_sessions (crew_id, token_hash, user_agent)
  values (p_crew_id, extensions.digest(v_token, 'sha256'), left(p_user_agent, 200));
  return jsonb_build_object('ok', true, 'token', v_token,
    'crew', jsonb_build_object('id', p_crew_id, 'name', v_name));
end $function$;

CREATE OR REPLACE FUNCTION sameday.crew_logout(p_token text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  update sameday.crew_sessions set revoked_at = now()
   where token_hash = digest(p_token, 'sha256') and revoked_at is null;
$function$;

CREATE OR REPLACE FUNCTION sameday.crew_picker(p_business_slug text)
 RETURNS TABLE(id uuid, display_name text, has_pin boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select c.id, c.display_name, c.pin_hash is not null
    from sameday.crew c join sameday.businesses b on b.id = c.business_id
   where b.slug = p_business_slug and b.is_active and c.is_active
   order by c.sort_order, c.display_name;
$function$;

CREATE OR REPLACE FUNCTION sameday.crew_today(p_token text, p_all boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_crew uuid := sameday.crew_from_token(p_token); v_biz uuid; v_name text; v_d date;
begin
  select c.business_id, c.display_name into v_biz, v_name from sameday.crew c where c.id = v_crew;
  v_d := sameday.biz_today(v_biz);
  return jsonb_build_object('me', jsonb_build_object('id', v_crew, 'name', v_name),
    'date', v_d,
    'areas', sameday._clean_day(v_biz, v_d, case when p_all then null else v_crew end));
end $function$;

CREATE OR REPLACE FUNCTION sameday.crew_uncheck(p_token text, p_task_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_crew uuid := sameday.crew_from_token(p_token); v_biz uuid; v_n int;
begin
  select business_id into v_biz from sameday.crew where id = v_crew;
  delete from sameday.clean_checks
   where task_id = p_task_id and business_id = v_biz and crew_id = v_crew
     and done_on = sameday.biz_today(v_biz);
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'Only the person who ticked it can undo it, on the same day.' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION sameday.daily_report(p_business_slug text DEFAULT 'mdc'::text, p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare
  v_biz      uuid;
  v_name     text;
  v_tz       text;
  v_date     date;
  v_role     text;
  v_week     date;
  v_out      jsonb;
begin
  select id, name, timezone into v_biz, v_name, v_tz
    from businesses where slug = p_business_slug and is_active;
  if v_biz is null then
    raise exception 'No such business: %', p_business_slug;
  end if;

  v_date := coalesce(p_date, (now() at time zone v_tz)::date);
  v_week := v_date - ((extract(isodow from v_date)::int) - 1);

  v_role := coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', current_user);
  if v_role not in ('service_role', 'postgres') and not is_admin(v_biz) then
    raise exception 'Not allowed';
  end if;

  with
  rd as (
    select r.id, r.status, r.started_at, r.completed_at, r.cancel_reason, r.notes,
           r.driver_id,
           rt.name as run_name, rt.sort_order, rt.start_time,
           d.display_name as driver,
           vl.odometer_start, vl.odometer_end, vl.failed as check_failed,
           vl.skipped as check_skipped, vl.skip_reason, vl.answers,
           v.label as van, v.rego
      from run_days r
      join routes rt on rt.id = r.route_id
      left join drivers d on d.id = r.driver_id
      left join vehicle_logs vl on vl.id = r.vehicle_log_id
      left join vehicles v on v.id = vl.vehicle_id
     where r.business_id = v_biz and r.service_date = v_date
  ),
  st as (
    select s.*, rd.run_name, rd.sort_order, rd.driver, rd.status as run_status,
           coalesce(ad.display_name, rd.driver) as worked_by
      from run_stops s
      join rd on rd.id = s.run_day_id
      left join drivers ad on ad.id = s.assigned_driver_id
     where s.tickable
  ),
  tot as (
    select count(*)                                     as stops,
           count(*) filter (where status = 'done')       as done,
           count(*) filter (where status = 'issue')      as issue,
           count(*) filter (where status = 'pending')    as pending,
           count(*) filter (where status = 'skipped')    as skipped,
           count(*) filter (where origin = 'adhoc')      as adhoc,
           count(*) filter (where loaded_at is not null) as loaded
      from st
  )
  select jsonb_build_object(
    'business',     v_name,
    'date',         v_date,
    'weekday',      trim(to_char(v_date, 'Day')),
    'date_long',    trim(to_char(v_date, 'Day')) || ', ' || to_char(v_date, 'DD FMMonth YYYY'),
    'generated_at', to_char(now() at time zone v_tz, 'HH12:MIam'),

    'totals', (select jsonb_build_object(
        'stops', stops, 'done', done, 'issue', issue, 'pending', pending,
        'skipped', skipped, 'adhoc', adhoc, 'loaded', loaded,
        'completion', case when done + issue + pending > 0
                      then round(done::numeric * 100 / (done + issue + pending)) end)
      from tot),

    'runs', coalesce((select jsonb_agg(x order by x->>'sort', x->>'run') from (
        select jsonb_build_object(
          'run',       rd.run_name,
          'sort',      lpad(coalesce(rd.sort_order, 99)::text, 3, '0'),
          'driver',    coalesce(rd.driver, 'Nobody assigned'),
          'van',       rd.van, 'rego', rd.rego,
          'status',    rd.status,
          'cancel_reason', rd.cancel_reason,
          'started',   to_char(rd.started_at   at time zone v_tz, 'HH12:MIam'),
          'finished',  to_char(rd.completed_at at time zone v_tz, 'HH12:MIam'),
          'km',        case when rd.odometer_end is not null and rd.odometer_start is not null
                            then rd.odometer_end - rd.odometer_start end,
          'done',      count(s.*) filter (where s.status = 'done'),
          'issue',     count(s.*) filter (where s.status = 'issue'),
          'pending',   count(s.*) filter (where s.status = 'pending'),
          'skipped',   count(s.*) filter (where s.status = 'skipped'),
          'stops',     count(s.*),
          'last_tick', to_char(max(s.marked_at) at time zone v_tz, 'HH12:MIam')
        ) as x
        from rd left join st s on s.run_day_id = rd.id
        group by rd.id, rd.run_name, rd.sort_order, rd.driver, rd.van, rd.rego,
                 rd.status, rd.cancel_reason, rd.started_at, rd.completed_at,
                 rd.odometer_start, rd.odometer_end
      ) q), '[]'::jsonb),

    'missed', coalesce((select jsonb_agg(jsonb_build_object(
          'customer', coalesce(s.customer_name, c.name, s.label),
          'suburb',   coalesce(s.suburb, c.suburb),
          'phone',    coalesce(s.phone, c.phone),
          'run',      s.run_name,
          'driver',   coalesce(s.worked_by, 'Nobody assigned'),
          'time',     to_char(s.scheduled_time, 'HH12:MIam'),
          'adhoc',    s.origin = 'adhoc')
        order by s.sort_order, s.seq)
      from st s left join customers c on c.id = s.customer_id
     where s.status = 'pending' and s.run_status <> 'cancelled'), '[]'::jsonb),

    'issues', coalesce((select jsonb_agg(jsonb_build_object(
          'customer', coalesce(s.customer_name, c.name, s.label),
          'suburb',   coalesce(s.suburb, c.suburb),
          'phone',    coalesce(s.phone, c.phone),
          'run',      s.run_name,
          'driver',   coalesce(s.worked_by, ''),
          'reason',   s.issue_reason,
          'note',     s.issue_note,
          'at',       to_char(s.marked_at at time zone v_tz, 'HH12:MIam'))
        order by s.marked_at)
      from st s left join customers c on c.id = s.customer_id
     where s.status = 'issue'), '[]'::jsonb),

    'removed', coalesce((select jsonb_agg(jsonb_build_object(
          'customer', coalesce(s.customer_name, c.name, s.label),
          'run',      s.run_name,
          'reason',   s.skipped_reason)
        order by s.sort_order, s.seq)
      from st s left join customers c on c.id = s.customer_id
     where s.status = 'skipped'), '[]'::jsonb),

    'messages', coalesce((select jsonb_agg(jsonb_build_object(
          'to',      coalesce(d.display_name, 'Everyone'),
          'body',    m.body,
          'sent',    to_char(m.created_at at time zone v_tz, 'HH12:MIam'),
          'sent_by', a.full_name,
          'read',    to_char(rr.read_at at time zone v_tz, 'HH12:MIam'),
          'reply',   rr.reply)
        order by m.created_at)
      from driver_messages m
      left join drivers d on d.id = m.driver_id
      left join admins a on a.user_id = m.created_by
      left join driver_message_reads rr on rr.message_id = m.id
     where m.business_id = v_biz
       and (m.created_at at time zone v_tz)::date = v_date), '[]'::jsonb),

    'van_checks', coalesce((select jsonb_agg(jsonb_build_object(
          'driver',   d.display_name,
          'van',      v.label, 'rego', v.rego,
          'odometer', vl.odometer_start,
          'odometer_overridden', vl.odometer_overridden,
          'odometer_prev', vl.odometer_prev,
          'km',       case when vl.odometer_end is not null and vl.odometer_start is not null
                           then vl.odometer_end - vl.odometer_start end,
          'skipped',  vl.skipped,
          'skip_reason', vl.skip_reason,
          'failed',   vl.failed,
          'faults',   (select string_agg(trim(both from (a->>'label') ||
                              coalesce(' - ' || (a->>'note'), '')), '; ')
                         from jsonb_array_elements(coalesce(vl.answers, '[]'::jsonb)) a
                        where (a->>'ok') = 'false'))
        order by d.display_name)
      from vehicle_logs vl
      left join drivers d on d.id = vl.driver_id
      left join vehicles v on v.id = vl.vehicle_id
     where vl.business_id = v_biz and vl.service_date = v_date), '[]'::jsonb),

    'attention', coalesce((select jsonb_agg(t order by ord, t) from (
        select 1 as ord, rd.run_name || ' - ' || coalesce(rd.driver, 'nobody') ||
               ' never opened the app today' as t
          from rd where rd.status = 'planned'
           and exists (select 1 from st s where s.run_day_id = rd.id)
        union all
        select 2, rd.run_name || ' - ' || coalesce(rd.driver, 'the driver') ||
               ' started at ' || to_char(rd.started_at at time zone v_tz, 'HH12:MIam') ||
               ' and never finished the run'
          from rd where rd.status = 'in_progress' and rd.started_at is not null
        union all
        select 3, d.display_name || ' has not done the weekly van check'
          from drivers d
         where d.business_id = v_biz and d.is_active
           and exists (select 1 from rd where rd.driver_id = d.id and rd.status <> 'cancelled')
           and not exists (select 1 from vehicle_logs vl
                            where vl.driver_id = d.id and not vl.skipped
                              and jsonb_array_length(coalesce(vl.answers, '[]'::jsonb)) > 0
                              and vl.service_date between v_week and v_date)
        union all
        select 4, coalesce(v.label, 'A van') || ' failed the pre-start check (' ||
               coalesce(d.display_name, '?') || ')'
          from vehicle_logs vl
          left join vehicles v on v.id = vl.vehicle_id
          left join drivers d on d.id = vl.driver_id
         where vl.business_id = v_biz and vl.service_date = v_date and vl.failed
        union all
        select 4, coalesce(d.display_name, 'A driver') || ' skipped the pre-start check' ||
               coalesce(' - ' || vl.skip_reason, '')
          from vehicle_logs vl left join drivers d on d.id = vl.driver_id
         where vl.business_id = v_biz and vl.service_date = v_date and vl.skipped
        union all
        -- an odometer the driver confirmed past the sanity check. Usually a van
        -- swap or an earlier typo being corrected, occasionally a fresh typo --
        -- either way somebody should glance at it, because service due dates
        -- are worked out from this number.
        select 4, coalesce(v.label, 'A van') || ' odometer entered as ' ||
               to_char(vl.odometer_start, 'FM999,999,999') || ' km by ' ||
               coalesce(d.display_name, 'the driver') || ', last reading was ' ||
               to_char(vl.odometer_prev, 'FM999,999,999') || ' km'
          from vehicle_logs vl
          left join vehicles v on v.id = vl.vehicle_id
          left join drivers d on d.id = vl.driver_id
         where vl.business_id = v_biz and vl.service_date = v_date
           and vl.odometer_overridden and vl.odometer_prev is not null
        union all
        select 5, 'Message to ' || coalesce(d.display_name, 'everyone') ||
               ' still unread: ' || m.body
          from driver_messages m
          left join drivers d on d.id = m.driver_id
         where m.business_id = v_biz
           and (m.created_at at time zone v_tz)::date = v_date
           and not exists (select 1 from driver_message_reads r where r.message_id = m.id)
        union all
        select 6, d.display_name || ' is locked out until ' ||
               to_char(d.locked_until at time zone v_tz, 'HH12:MIam') || ' (five wrong PINs)'
          from drivers d
         where d.business_id = v_biz and d.locked_until > now()
        union all
        select 7, v.label || ' (' || v.rego || ') - service ' ||
               case when v.service_due_km - v.odometer < 0
                    then abs(v.service_due_km - v.odometer)::text || ' km overdue'
                    else 'due in ' || (v.service_due_km - v.odometer)::text || ' km' end
          from vehicles v
         where v.business_id = v_biz and v.is_active
           and v.service_due_km is not null and v.odometer is not null
           and v.service_due_km - v.odometer <= 500
        union all
        select 7, v.label || ' (' || v.rego || ') - service due ' ||
               case when v.service_due_date < v_date
                    then (v_date - v.service_due_date)::text || ' days ago'
                    else 'in ' || (v.service_due_date - v_date)::text || ' days' end
          from vehicles v
         where v.business_id = v_biz and v.is_active
           and v.service_due_date is not null and v.service_due_date - v_date <= 14
        union all
        select 8, v.label || ' (' || v.rego || ') - rego ' ||
               case when v.rego_expiry < v_date then 'EXPIRED'
                    else 'expires in ' || (v.rego_expiry - v_date)::text || ' days' end
          from vehicles v
         where v.business_id = v_biz and v.is_active
           and v.rego_expiry is not null and v.rego_expiry - v_date <= 30
      ) q), '[]'::jsonb),

    'recipients', coalesce((select jsonb_agg(jsonb_build_object(
          'email', email, 'name', full_name) order by created_at)
      from report_recipients where business_id = v_biz and is_active), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$function$;

CREATE OR REPLACE FUNCTION sameday.deactivate_driver_sessions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
begin
  if old.is_active and not new.is_active then
    update driver_sessions set revoked_at = now()
     where driver_id = new.id and revoked_at is null;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_ack_message(p_token text, p_message_id uuid, p_reply text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid;
begin
  v_driver := sameday.driver_from_token(p_token);
  insert into sameday.driver_message_reads (message_id, driver_id, reply)
  values (p_message_id, v_driver, nullif(btrim(coalesce(p_reply,'')), ''))
  on conflict (message_id, driver_id) do update
    set reply = coalesce(excluded.reply, driver_message_reads.reply);
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_close_vehicle_log(p_token text, p_odometer integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid; v_biz uuid; v_date date; v_start int; v_log uuid;
begin
  v_driver := sameday.driver_from_token(p_token);
  select business_id into v_biz from sameday.drivers where id = v_driver;
  v_date := sameday.biz_today(v_biz);
  select id, odometer_start into v_log, v_start from sameday.vehicle_logs
   where driver_id = v_driver and service_date = v_date and ended_at is null
   order by started_at desc limit 1;
  if v_log is null then return; end if;
  update sameday.vehicle_logs
     set ended_at = now(),
         odometer_end = case when p_odometer is not null and (v_start is null or p_odometer >= v_start)
                             then p_odometer else null end
   where id = v_log;
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_finish_run(p_token text, p_run_day_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid; v_open int; v_others int;
begin
  v_driver := sameday.driver_from_token(p_token);

  if not exists (select 1 from sameday.run_days rd
                  where rd.id = p_run_day_id
                    and (rd.driver_id = v_driver
                         or exists (select 1 from sameday.run_stops s
                                     where s.run_day_id = rd.id
                                       and s.assigned_driver_id = v_driver))) then
    raise exception 'That run is not yours.' using errcode = 'P0001';
  end if;

  select count(*) filter (where coalesce(s.assigned_driver_id, rd.driver_id) = v_driver),
         count(*) filter (where coalesce(s.assigned_driver_id, rd.driver_id) is distinct from v_driver)
    into v_open, v_others
    from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id
   where s.run_day_id = p_run_day_id
     and s.status = 'pending' and s.tickable;

  if v_open > 0 then
    raise exception 'Still % stop(s) to go.', v_open using errcode = 'P0001';
  end if;

  if v_others > 0 then
    return jsonb_build_object('run_day_id', p_run_day_id, 'status', 'open',
                              'others_pending', v_others);
  end if;

  update sameday.run_days set status = 'complete', completed_at = coalesce(completed_at, now())
   where id = p_run_day_id;

  return jsonb_build_object('run_day_id', p_run_day_id, 'status', 'complete');
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_from_token(p_token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid;
begin
  update sameday.driver_sessions s set last_seen_at = now()
   where s.token_hash = digest(p_token, 'sha256')
     and s.revoked_at is null and s.expires_at > now()
  returning s.driver_id into v_driver;
  if v_driver is null then
    raise exception 'Session expired. Sign in again.' using errcode = '28000';
  end if;
  if not exists (select 1 from sameday.drivers d where d.id = v_driver and d.is_active) then
    raise exception 'Session expired. Sign in again.' using errcode = '28000';
  end if;
  return v_driver;
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_inbox(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid; v_biz uuid;
begin
  v_driver := sameday.driver_from_token(p_token);
  select business_id into v_biz from sameday.drivers where id = v_driver;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', m.id, 'body', m.body, 'created_at', m.created_at)
           order by m.created_at)
      from sameday.driver_messages m
     where m.business_id = v_biz
       and (m.driver_id is null or m.driver_id = v_driver)
       and m.expires_at > now()
       and not exists (select 1 from sameday.driver_message_reads r
                        where r.message_id = m.id and r.driver_id = v_driver)),
    '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_login(p_business_slug text, p_driver_id uuid, p_pin text, p_user_agent text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_hash text; v_locked timestamptz; v_name text;
        v_token text; v_fails int; v_mins int; v_found boolean := false;
begin
  select b.id into v_biz from sameday.businesses b
   where b.slug = p_business_slug and b.is_active;
  if v_biz is null then raise exception 'Unknown business' using errcode = 'P0001'; end if;

  select true, d.pin_hash, d.locked_until, d.display_name
    into v_found, v_hash, v_locked, v_name
    from sameday.drivers d
   where d.id = p_driver_id and d.business_id = v_biz and d.is_active;
  if not coalesce(v_found, false) then
    raise exception 'Unknown driver' using errcode = 'P0001';
  end if;

  if v_hash is null then
    return jsonb_build_object('ok', false, 'no_pin', true,
      'message', 'No PIN set for you yet. Ask the office.');
  end if;

  if v_locked is not null and v_locked > now() then
    v_mins := greatest(1, ceil(extract(epoch from v_locked - now()) / 60))::int;
    return jsonb_build_object('ok', false, 'locked', true,
      'message', format('Too many wrong PINs. Try again in %s minute%s.',
                        v_mins, case when v_mins = 1 then '' else 's' end));
  end if;

  if v_hash <> crypt(p_pin, v_hash) then
    insert into sameday.driver_login_attempts (driver_id, business_id, succeeded)
    values (p_driver_id, v_biz, false);

    select count(*) into v_fails
      from sameday.driver_login_attempts a
     where a.driver_id = p_driver_id and not a.succeeded
       and a.attempted_at > now() - interval '15 minutes'
       and a.attempted_at > coalesce(
             (select max(s.attempted_at) from sameday.driver_login_attempts s
               where s.driver_id = p_driver_id and s.succeeded), '-infinity'::timestamptz);

    if v_fails >= 5 then
      update sameday.drivers set locked_until = now() + interval '15 minutes'
       where id = p_driver_id;
      return jsonb_build_object('ok', false, 'locked', true,
        'message', 'Too many wrong PINs. Try again in 15 minutes.');
    end if;

    return jsonb_build_object('ok', false, 'locked', false,
      'attempts_left', 5 - v_fails,
      'message', format('That PIN is not right. %s tr%s left before it locks.',
                        5 - v_fails, case when 5 - v_fails = 1 then 'y' else 'ies' end));
  end if;

  insert into sameday.driver_login_attempts (driver_id, business_id, succeeded)
  values (p_driver_id, v_biz, true);
  update sameday.drivers set locked_until = null where id = p_driver_id;

  v_token := encode(extensions.gen_random_bytes(32), 'base64');
  v_token := replace(replace(replace(v_token, '+', '-'), '/', '_'), '=', '');

  insert into sameday.driver_sessions (driver_id, token_hash, user_agent)
  values (p_driver_id, extensions.digest(v_token, 'sha256'), p_user_agent);

  return jsonb_build_object('ok', true, 'token', v_token,
    'driver', jsonb_build_object('id', p_driver_id, 'name', v_name),
    'expires_at', now() + interval '30 days');
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_logout(p_token text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
begin
  update sameday.driver_sessions set revoked_at = now()
   where token_hash = digest(p_token, 'sha256') and revoked_at is null;
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_mark_loaded(p_token text, p_run_stop_id uuid, p_loaded boolean DEFAULT true, p_client_event_id uuid DEFAULT NULL::uuid, p_marked_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid; v_marked timestamptz; v_s record;
begin
  v_driver := sameday.driver_from_token(p_token);

  -- replay of a queued offline action: already recorded, return current state
  if p_client_event_id is not null
     and exists (select 1 from sameday.stop_events where client_event_id = p_client_event_id) then
    return (select to_jsonb(s) from sameday.run_stops s where s.id = p_run_stop_id);
  end if;

  select s.*, rd.driver_id as day_driver into v_s
    from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id
   where s.id = p_run_stop_id;
  if v_s.id is null then raise exception 'Stop not found' using errcode = 'P0001'; end if;
  if coalesce(v_s.assigned_driver_id, v_s.day_driver) <> v_driver then
    raise exception 'That stop is not on your run.' using errcode = '42501';
  end if;
  if not v_s.tickable then
    raise exception 'That one is a direction, not a stop.' using errcode = 'P0001';
  end if;

  v_marked := least(greatest(coalesce(p_marked_at, now()), now() - interval '36 hours'),
                    now() + interval '5 minutes');

  update sameday.run_stops
     set loaded_at = case when p_loaded then v_marked else null end,
         loaded_by_driver_id = case when p_loaded then v_driver else null end
   where id = p_run_stop_id;

  insert into sameday.stop_events (run_stop_id, client_event_id, driver_id, actor, action,
                                  marked_at, was_offline)
  values (p_run_stop_id, coalesce(p_client_event_id, gen_random_uuid()), v_driver, 'driver',
          case when p_loaded then 'loaded' else 'unloaded' end, v_marked,
          p_marked_at is not null and p_marked_at < now() - interval '2 minutes');

  return (select to_jsonb(s) from sameday.run_stops s where s.id = p_run_stop_id);
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_mark_stop(p_token text, p_run_stop_id uuid, p_status text, p_issue_reason text DEFAULT NULL::text, p_issue_note text DEFAULT NULL::text, p_client_event_id uuid DEFAULT NULL::uuid, p_marked_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid; v_marked timestamptz; v_s record;
begin
  v_driver := sameday.driver_from_token(p_token);
  if p_status not in ('done','issue') then
    raise exception 'bad status %', p_status using errcode = 'P0001';
  end if;
  if p_status = 'issue' and coalesce(p_issue_reason,'') not in ('nobody_home','nothing_ready','other') then
    raise exception 'An issue needs a reason.' using errcode = 'P0001';
  end if;
  if p_client_event_id is not null
     and exists (select 1 from sameday.stop_events where client_event_id = p_client_event_id) then
    return (select to_jsonb(s) from sameday.run_stops s where s.id = p_run_stop_id);
  end if;
  select s.*, rd.driver_id as day_driver into v_s
    from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id
   where s.id = p_run_stop_id;
  if v_s.id is null then raise exception 'Stop not found' using errcode = 'P0001'; end if;
  if coalesce(v_s.assigned_driver_id, v_s.day_driver) <> v_driver then
    raise exception 'That stop is not on your run.' using errcode = '42501';
  end if;
  if not v_s.tickable then
    raise exception 'That one is a direction, not a stop.' using errcode = 'P0001';
  end if;
  v_marked := least(greatest(coalesce(p_marked_at, now()), now() - interval '36 hours'),
                    now() + interval '5 minutes');
  update sameday.run_stops s
     set status = p_status,
         issue_reason = case when p_status = 'issue' then p_issue_reason end,
         issue_note   = case when p_status = 'issue' then nullif(btrim(p_issue_note), '') end,
         marked_at = v_marked, recorded_at = now(), marked_by_driver_id = v_driver,
         customer_name  = coalesce(c.name, s.label),
         address_line   = c.address_line, suburb = c.suburb, phone = c.phone,
         contact_name   = c.contact_name,
         standing_order = coalesce(s.standing_order, c.standing_order),
         access_notes   = c.access_notes
    from (select * from sameday.customers where id = v_s.customer_id) c
   where s.id = p_run_stop_id;
  update sameday.run_stops s
     set status = p_status,
         issue_reason = case when p_status = 'issue' then p_issue_reason end,
         issue_note   = case when p_status = 'issue' then nullif(btrim(p_issue_note), '') end,
         marked_at = v_marked, recorded_at = now(), marked_by_driver_id = v_driver,
         customer_name = coalesce(s.customer_name, s.label)
   where s.id = p_run_stop_id and s.customer_id is null;
  insert into sameday.stop_events (run_stop_id, client_event_id, driver_id, actor, action,
    issue_reason, issue_note, marked_at, was_offline)
  values (p_run_stop_id, coalesce(p_client_event_id, gen_random_uuid()), v_driver, 'driver',
          p_status, p_issue_reason, p_issue_note, v_marked,
          p_marked_at is not null and p_marked_at < now() - interval '2 minutes');
  update sameday.run_days set status = 'in_progress', started_at = coalesce(started_at, now())
   where id = v_s.run_day_id and status = 'planned';
  return (select to_jsonb(s) from sameday.run_stops s where s.id = p_run_stop_id);
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_start_vehicle_log(p_token text, p_vehicle_id uuid, p_odometer integer, p_answers jsonb DEFAULT '[]'::jsonb, p_skipped boolean DEFAULT false, p_skip_reason text DEFAULT NULL::text, p_override boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare
  v_driver uuid; v_biz uuid; v_date date; v_prev int; v_failed boolean; v_id uuid;
  v_odd boolean := false;          -- the reading does not follow on from the last one
begin
  v_driver := sameday.driver_from_token(p_token);
  select business_id into v_biz from sameday.drivers where id = v_driver;
  v_date := sameday.biz_today(v_biz);

  select odometer into v_prev from sameday.vehicles
   where id = p_vehicle_id and business_id = v_biz and is_active;
  if not found then raise exception 'Unknown van' using errcode = 'P0001'; end if;

  if p_skipped then
    if coalesce(btrim(p_skip_reason), '') = '' then
      raise exception 'Say why the check was skipped.' using errcode = 'P0001';
    end if;
  else
    if p_odometer is null then
      raise exception 'Enter the odometer reading.' using errcode = 'P0001';
    end if;

    -- Not a van. No confirmation gets past this one.
    if p_odometer < 0 or p_odometer > 2000000 then
      raise exception 'That reading (%) is not a real odometer. Check and re-enter.',
        p_odometer using errcode = 'P0001';
    end if;

    v_odd := v_prev is not null
             and (p_odometer < v_prev or p_odometer > v_prev + 1500);

    -- P0002, not P0001: the phone offers to confirm this one rather than
    -- treating it as a dead end.
    if v_odd and not p_override then
      if p_odometer < v_prev then
        raise exception 'That reading (%) is below the last one (%).',
          p_odometer, v_prev using errcode = 'P0002';
      else
        raise exception 'That reading (%) is more than 1500km above the last one (%).',
          p_odometer, v_prev using errcode = 'P0002';
      end if;
    end if;

    -- anything answered "no" demands a note, or the check is theatre
    if exists (select 1 from jsonb_array_elements(p_answers) a
                where (a->>'ok')::boolean is false
                  and coalesce(btrim(a->>'note'), '') = '') then
      raise exception 'Add a note for anything that is not right.' using errcode = 'P0001';
    end if;
  end if;

  v_failed := exists (select 1 from jsonb_array_elements(p_answers) a
                       where (a->>'ok')::boolean is false);

  insert into sameday.vehicle_logs (business_id, vehicle_id, driver_id, service_date,
    odometer_start, answers, failed, skipped, skip_reason,
    odometer_overridden, odometer_prev)
  values (v_biz, p_vehicle_id, v_driver, v_date,
          case when p_skipped then null else p_odometer end,
          coalesce(p_answers, '[]'::jsonb), v_failed, p_skipped, p_skip_reason,
          not p_skipped and v_odd,
          case when not p_skipped and v_odd then v_prev end)
  returning id into v_id;

  -- The driver is the one standing at the van. Once they have confirmed the
  -- number, it is the number -- including when it is lower than what was on
  -- file, which is what a van swap or a corrected typo looks like.
  if not p_skipped then
    update sameday.vehicles set odometer = p_odometer, odometer_at = now() where id = p_vehicle_id;
  end if;

  update sameday.run_days set vehicle_log_id = v_id
   where service_date = v_date
     and (driver_id = v_driver
          or exists (select 1 from sameday.run_stops rs
                      where rs.run_day_id = run_days.id and rs.assigned_driver_id = v_driver));

  return jsonb_build_object('id', v_id, 'service_date', v_date, 'failed', v_failed,
                            'odometer_overridden', not p_skipped and v_odd);
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_today(p_token text, p_service_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid; v_biz uuid; v_date date; v_r record;
begin
  v_driver := sameday.driver_from_token(p_token);
  select business_id into v_biz from sameday.drivers where id = v_driver;
  v_date := coalesce(p_service_date, sameday.biz_today(v_biz));
  for v_r in select id from sameday.routes where business_id = v_biz and is_active loop
    perform sameday.ensure_run_day(v_r.id, v_date);
  end loop;
  return jsonb_build_object(
    'driver', (select jsonb_build_object('id', d.id, 'name', d.display_name)
                 from sameday.drivers d where d.id = v_driver),
    'service_date', v_date,
    'server_time', now(),
    'vehicle_log', (select to_jsonb(l) from sameday.vehicle_logs l
                     where l.driver_id = v_driver and l.service_date = v_date
                     order by l.started_at desc limit 1),
    'runs', coalesce((select jsonb_agg(r order by r->>'route_name') from (
          select jsonb_build_object(
                   'run_day_id', rd.id, 'route_name', rt.name, 'start_time', rt.start_time,
                   'status', rd.status, 'cancel_reason', rd.cancel_reason,
                   'cancel_label', (select ce.label from sameday.calendar_exceptions ce
                                     where ce.business_id = v_biz and ce.exception_date = v_date
                                       and (ce.route_id = rd.route_id or ce.route_id is null)
                                     order by (ce.route_id is not null) desc limit 1),
                   'stops', coalesce((select jsonb_agg(jsonb_build_object(
                              'id', s.id, 'seq', s.seq, 'kind', s.kind,
                              'tickable', s.tickable, 'status', s.status,
                              'loaded_at', s.loaded_at,
                              'scheduled_time', s.scheduled_time, 'earliest_time', s.earliest_time,
                              'name', case when s.status = 'pending' then coalesce(c.name, s.label)
                                           else coalesce(s.customer_name, s.label) end,
                              'address', case when s.status = 'pending' then c.address_line else s.address_line end,
                              'suburb', case when s.status = 'pending' then c.suburb else s.suburb end,
                              'phone', case when s.status = 'pending' then c.phone else s.phone end,
                              'contact_name', case when s.status = 'pending' then c.contact_name else s.contact_name end,
                              'standing_order', case when s.status = 'pending'
                                                     then coalesce(s.standing_order, c.standing_order)
                                                     else s.standing_order end,
                              'access_notes', case when s.status = 'pending' then c.access_notes else s.access_notes end,
                              'issue_reason', s.issue_reason, 'issue_note', s.issue_note,
                              'marked_at', s.marked_at)
                            order by s.seq, s.created_at)
                       from sameday.run_stops s
                       left join sameday.customers c on c.id = s.customer_id
                      where s.run_day_id = rd.id and s.status <> 'skipped'
                        and coalesce(s.assigned_driver_id, rd.driver_id) = v_driver), '[]'::jsonb)) as r
            from sameday.run_days rd
            join sameday.routes rt on rt.id = rd.route_id
           where rd.service_date = v_date and rd.business_id = v_biz
             and (rd.driver_id = v_driver
                  or exists (select 1 from sameday.run_stops s2
                              where s2.run_day_id = rd.id and s2.assigned_driver_id = v_driver
                                and s2.status <> 'skipped'))) q), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_undo_stop(p_token text, p_run_stop_id uuid, p_client_event_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid; v_s record;
begin
  v_driver := sameday.driver_from_token(p_token);
  select s.*, rd.driver_id as day_driver into v_s
    from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id
   where s.id = p_run_stop_id;
  if v_s.id is null then raise exception 'Stop not found' using errcode = 'P0001'; end if;
  if coalesce(v_s.assigned_driver_id, v_s.day_driver) <> v_driver then
    raise exception 'That stop is not on your run.' using errcode = '42501';
  end if;
  update sameday.run_stops
     set status = 'pending', issue_reason = null, issue_note = null,
         marked_at = null, recorded_at = null
   where id = p_run_stop_id;
  insert into sameday.stop_events (run_stop_id, client_event_id, driver_id, actor, action, marked_at)
  values (p_run_stop_id, coalesce(p_client_event_id, gen_random_uuid()), v_driver, 'driver', 'undo', now());
  return (select to_jsonb(s) from sameday.run_stops s where s.id = p_run_stop_id);
end $function$;

CREATE OR REPLACE FUNCTION sameday.driver_vehicle_options(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_driver uuid; v_biz uuid; v_date date; v_week_start date; v_checked boolean;
begin
  v_driver := sameday.driver_from_token(p_token);
  select business_id into v_biz from sameday.drivers where id = v_driver;
  v_date := sameday.biz_today(v_biz);
  v_week_start := v_date - ((extract(isodow from v_date)::int - 1));   -- Monday

  select exists (
    select 1 from sameday.vehicle_logs l
     where l.driver_id = v_driver
       and l.service_date >= v_week_start
       and not l.skipped
       and jsonb_array_length(coalesce(l.answers,'[]'::jsonb)) > 0)
    into v_checked;

  return jsonb_build_object(
    'service_date', v_date,
    'week_start', v_week_start,
    'needs_check', not v_checked,
    'existing', (select to_jsonb(l) from sameday.vehicle_logs l
       where l.driver_id = v_driver and l.service_date = v_date and l.ended_at is null
       order by l.started_at desc limit 1),
    'last_vehicle_id', (select l.vehicle_id from sameday.vehicle_logs l
       where l.driver_id = v_driver order by l.service_date desc, l.started_at desc limit 1),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object(
               'id', v.id, 'rego', v.rego, 'label', v.label, 'odometer', v.odometer,
               'service_due_date', v.service_due_date, 'service_due_km', v.service_due_km,
               'rego_expiry', v.rego_expiry,
               'service_soon', (v.service_due_km is not null and v.odometer is not null
                    and v.service_due_km - v.odometer <= 500)
                 or (v.service_due_date is not null and v.service_due_date - v_date <= 14),
               'rego_soon', v.rego_expiry is not null and v.rego_expiry - v_date <= 30)
               order by v.label)
        from sameday.vehicles v where v.business_id = v_biz and v.is_active), '[]'::jsonb),
    'check_items', coalesce((select jsonb_agg(
        jsonb_build_object('id', i.id, 'label', i.label, 'ok_answer', i.ok_answer)
        order by i.sort_order)
        from sameday.vehicle_check_items i
       where i.business_id = v_biz and i.is_active), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION sameday.ensure_run_day(p_route_id uuid, p_service_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid; v_driver uuid; v_wd smallint; v_action text; v_id uuid; v_status text;
begin
  select business_id, default_driver_id into v_biz, v_driver
    from sameday.routes where id = p_route_id and is_active;
  if v_biz is null then
    raise exception 'route % not found or inactive', p_route_id using errcode = 'P0001';
  end if;
  v_wd := extract(isodow from p_service_date)::smallint;
  perform pg_advisory_xact_lock(hashtextextended(p_route_id::text || p_service_date::text, 0));
  select action into v_action from sameday.calendar_exceptions
   where business_id = v_biz and exception_date = p_service_date
     and (route_id = p_route_id or route_id is null)
   order by (route_id is not null) desc limit 1;
  insert into sameday.run_days (business_id, route_id, service_date, driver_id, status)
  values (v_biz, p_route_id, p_service_date, v_driver,
          case when v_action = 'no_run' then 'cancelled' else 'planned' end)
  on conflict (route_id, service_date) do nothing;
  select id, status into v_id, v_status
    from sameday.run_days where route_id = p_route_id and service_date = p_service_date;
  if v_status = 'cancelled' then return v_id; end if;
  insert into sameday.run_stops (
    business_id, run_day_id, customer_id, route_stop_id, seq,
    kind, label, tickable, scheduled_time, earliest_time, origin)
  select v_biz, v_id, rs.customer_id, rs.id, rs.seq, rs.kind, rs.label,
         case when rs.kind = 'customer' then true else rs.tickable end,
         rs.scheduled_time, coalesce(rs.earliest_time, c.earliest_time), 'template'
    from sameday.route_stops rs
    left join sameday.customers c on c.id = rs.customer_id
   where rs.route_id = p_route_id and rs.weekday = v_wd
     and rs.active_from <= p_service_date
     and (rs.active_to is null or rs.active_to >= p_service_date)
     and (rs.customer_id is null or c.archived_at is null)
     and case rs.frequency
           when 'weekly'      then true
           when 'fortnightly' then mod(p_service_date - rs.anchor_date, 14) = 0
           when 'monthly_nth' then ceil(extract(day from p_service_date) / 7.0) = rs.nth_of_month
           else false end
  -- run_stops_template_uq is a PARTIAL index, so the predicate must be repeated
  -- here or Postgres cannot infer which index the conflict target means
  on conflict (run_day_id, route_stop_id) where route_stop_id is not null do nothing;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION sameday.grant_admin_on_confirm()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_inv record; v_biz uuid; v_first boolean;
begin
  if new.email is null or new.email_confirmed_at is null then
    return new;
  end if;

  select id into v_biz from sameday.businesses where slug = 'mdc';
  if v_biz is null then return new; end if;

  select * into v_inv from sameday.invites
   where lower(email) = lower(new.email) and business_id = v_biz;

  if v_inv.email is not null then
    insert into sameday.admins (user_id, business_id, full_name, role)
    values (new.id, v_biz, coalesce(v_inv.full_name, split_part(new.email, '@', 1)), v_inv.role)
    on conflict (user_id, business_id) do update set role = excluded.role;
    update sameday.invites set accepted_at = now() where lower(email) = lower(new.email);
    return new;
  end if;

  -- bootstrap only: the very first account, so the owner can create invites
  select not exists (select 1 from sameday.admins where business_id = v_biz) into v_first;
  if v_first and new.email ilike '%@hudsongroup.com.au' then
    insert into sameday.admins (user_id, business_id, full_name, role)
    values (new.id, v_biz, split_part(new.email, '@', 1), 'owner')
    on conflict (user_id, business_id) do nothing;
  end if;

  return new;
end $function$;

CREATE OR REPLACE FUNCTION sameday.import_customers_apply(p_business_id uuid, p_rows jsonb, p_filename text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare r jsonb; m record; v_created int := 0; v_updated int := 0; v_skipped int := 0;
        v_name text; v_time time; v_has_time boolean;
begin
  if not sameday.is_admin(p_business_id) then
    raise exception 'not authorised' using errcode = '42501';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_name := btrim(coalesce(r->>'name', ''));
    if v_name = '' then v_skipped := v_skipped + 1; continue; end if;

    v_has_time := r ? 'earliest_time';
    begin v_time := nullif(btrim(coalesce(r->>'earliest_time','')), '')::time;
    exception when others then v_time := null; end;

    select * into m from sameday.import_match_customer(p_business_id, r) limit 1;

    if m.customer_id is null then
      insert into sameday.customers (business_id, name, address_line, suburb, postcode,
        phone, contact_name, standing_order, access_notes, earliest_time, external_ref)
      values (p_business_id, v_name,
        nullif(btrim(coalesce(r->>'address_line','')), ''),
        nullif(btrim(coalesce(r->>'suburb','')), ''),
        nullif(btrim(coalesce(r->>'postcode','')), ''),
        nullif(btrim(coalesce(r->>'phone','')), ''),
        nullif(btrim(coalesce(r->>'contact_name','')), ''),
        nullif(btrim(coalesce(r->>'standing_order','')), ''),
        nullif(btrim(coalesce(r->>'access_notes','')), ''),
        case when v_has_time then v_time else null end,
        nullif(btrim(coalesce(r->>'external_ref','')), ''));
      v_created := v_created + 1;
    else
      update sameday.customers c set
        name           = case when r ? 'name'           then v_name else c.name end,
        address_line   = case when r ? 'address_line'   then nullif(btrim(coalesce(r->>'address_line','')),'')   else c.address_line end,
        suburb         = case when r ? 'suburb'         then nullif(btrim(coalesce(r->>'suburb','')),'')         else c.suburb end,
        postcode       = case when r ? 'postcode'       then nullif(btrim(coalesce(r->>'postcode','')),'')       else c.postcode end,
        phone          = case when r ? 'phone'          then nullif(btrim(coalesce(r->>'phone','')),'')          else c.phone end,
        contact_name   = case when r ? 'contact_name'   then nullif(btrim(coalesce(r->>'contact_name','')),'')   else c.contact_name end,
        standing_order = case when r ? 'standing_order' then nullif(btrim(coalesce(r->>'standing_order','')),'') else c.standing_order end,
        access_notes   = case when r ? 'access_notes'   then nullif(btrim(coalesce(r->>'access_notes','')),'')   else c.access_notes end,
        external_ref   = case when r ? 'external_ref'   then nullif(btrim(coalesce(r->>'external_ref','')),'')   else c.external_ref end,
        earliest_time  = case when v_has_time then v_time else c.earliest_time end
       where c.id = m.customer_id;
      v_updated := v_updated + 1;
    end if;
  end loop;

  insert into sameday.import_batches (business_id, kind, filename, raw_payload, summary)
  values (p_business_id, 'customers', p_filename, p_rows,
          jsonb_build_object('created', v_created, 'updated', v_updated, 'skipped', v_skipped));

  return jsonb_build_object('created', v_created, 'updated', v_updated, 'skipped', v_skipped);
end $function$;

CREATE OR REPLACE FUNCTION sameday.import_customers_plan(p_business_id uuid, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare r jsonb; i int := 0; m record; out jsonb := '[]'::jsonb;
        v_name text; v_changes text[]; c record;
begin
  if not sameday.is_admin(p_business_id) then
    raise exception 'not authorised' using errcode = '42501';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_name := btrim(coalesce(r->>'name', ''));

    if v_name = '' then
      out := out || jsonb_build_object('row', i, 'action', 'problem',
                      'name', '', 'why', 'No name in this row');
      continue;
    end if;

    select * into m from sameday.import_match_customer(p_business_id, r) limit 1;

    if m.customer_id is null then
      out := out || jsonb_build_object('row', i, 'action', 'create', 'name', v_name);
    else
      select * into c from sameday.customers where id = m.customer_id;
      v_changes := array[]::text[];
      if r ? 'name'           and lower(btrim(coalesce(c.name,'')))    is distinct from lower(v_name)                            then v_changes := v_changes || 'name'::text; end if;
      if r ? 'address_line'   and coalesce(btrim(c.address_line),'')   is distinct from btrim(coalesce(r->>'address_line',''))   then v_changes := v_changes || 'address'::text; end if;
      if r ? 'suburb'         and coalesce(btrim(c.suburb),'')         is distinct from btrim(coalesce(r->>'suburb',''))         then v_changes := v_changes || 'suburb'::text; end if;
      if r ? 'postcode'       and coalesce(btrim(c.postcode),'')       is distinct from btrim(coalesce(r->>'postcode',''))       then v_changes := v_changes || 'postcode'::text; end if;
      if r ? 'phone'          and coalesce(btrim(c.phone),'')          is distinct from btrim(coalesce(r->>'phone',''))          then v_changes := v_changes || 'phone'::text; end if;
      if r ? 'contact_name'   and coalesce(btrim(c.contact_name),'')   is distinct from btrim(coalesce(r->>'contact_name',''))   then v_changes := v_changes || 'contact'::text; end if;
      if r ? 'standing_order' and coalesce(btrim(c.standing_order),'') is distinct from btrim(coalesce(r->>'standing_order','')) then v_changes := v_changes || 'what to collect'::text; end if;
      if r ? 'access_notes'   and coalesce(btrim(c.access_notes),'')   is distinct from btrim(coalesce(r->>'access_notes',''))   then v_changes := v_changes || 'access notes'::text; end if;
      if r ? 'external_ref'   and coalesce(btrim(c.external_ref),'')   is distinct from btrim(coalesce(r->>'external_ref',''))   then v_changes := v_changes || 'reference'::text; end if;
      if r ? 'earliest_time'  and coalesce(to_char(c.earliest_time,'HH24:MI'),'')
                                                                      is distinct from left(btrim(coalesce(r->>'earliest_time','')),5) then v_changes := v_changes || 'not before'::text; end if;

      out := out || jsonb_build_object('row', i,
               'action', case when array_length(v_changes,1) is null then 'unchanged' else 'update' end,
               'name', v_name, 'id', m.customer_id, 'matched_on', m.how,
               'changes', to_jsonb(v_changes));
    end if;
  end loop;

  return jsonb_build_object('rows', out, 'summary', jsonb_build_object(
      'create',    (select count(*) from jsonb_array_elements(out) x where x->>'action' = 'create'),
      'update',    (select count(*) from jsonb_array_elements(out) x where x->>'action' = 'update'),
      'unchanged', (select count(*) from jsonb_array_elements(out) x where x->>'action' = 'unchanged'),
      'problem',   (select count(*) from jsonb_array_elements(out) x where x->>'action' = 'problem')));
end $function$;

CREATE OR REPLACE FUNCTION sameday.import_match_customer(p_biz uuid, p_row jsonb)
 RETURNS TABLE(customer_id uuid, how text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  with r as (
    select coalesce(p_row->>'id', '')            as raw_id,
           btrim(coalesce(p_row->>'external_ref', '')) as ref,
           btrim(coalesce(p_row->>'name', ''))   as nm,
           btrim(coalesce(p_row->>'suburb', '')) as sub
  )
  select c.id, 'id' from sameday.customers c, r
   where c.business_id = p_biz and c.archived_at is null
     and r.raw_id ~ '^[0-9a-fA-F-]{36}$' and c.id = r.raw_id::uuid
  union all
  select c.id, 'reference' from sameday.customers c, r
   where c.business_id = p_biz and c.archived_at is null
     and r.raw_id !~ '^[0-9a-fA-F-]{36}$'
     and r.ref <> '' and lower(c.external_ref) = lower(r.ref)
  union all
  select c.id, 'name and suburb' from sameday.customers c, r
   where c.business_id = p_biz and c.archived_at is null
     and r.raw_id !~ '^[0-9a-fA-F-]{36}$' and r.ref = ''
     and lower(btrim(c.name)) = lower(r.nm)
     and lower(btrim(coalesce(c.suburb, ''))) = lower(r.sub)
  limit 1;
$function$;

CREATE OR REPLACE FUNCTION sameday.is_admin(p_business_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select exists (
    select 1 from sameday.admins a
     where a.user_id = auth.uid()
       and a.role in ('owner','admin')
       and (p_business_id is null or a.business_id = p_business_id));
$function$;

CREATE OR REPLACE FUNCTION sameday.is_staff(p_business_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select exists (
    select 1 from sameday.admins a
     where a.user_id = auth.uid()
       and a.role in ('owner','admin','staff')
       and (p_business_id is null or a.business_id = p_business_id));
$function$;

CREATE OR REPLACE FUNCTION sameday.list_drivers_for_picker(p_business_slug text)
 RETURNS TABLE(id uuid, display_name text, has_pin boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select d.id, d.display_name, d.pin_hash is not null
    from sameday.drivers d
    join sameday.businesses b on b.id = d.business_id
   where b.slug = p_business_slug and b.is_active and d.is_active
   order by d.sort_order, d.display_name;
$function$;

CREATE OR REPLACE FUNCTION sameday.live_alert_acks(p_business_id uuid)
 RETURNS TABLE(alert_key text, context text, note text, snooze_until timestamp with time zone, acked_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select a.alert_key, a.context, a.note, a.snooze_until, a.acked_at
    from sameday.alert_acks a
   where a.business_id = p_business_id
     and a.snooze_until > now()
     and sameday.is_staff(p_business_id);
$function$;

CREATE OR REPLACE FUNCTION sameday.mark_report_sent(p_business_slug text, p_date date, p_kind text DEFAULT 'daily'::text, p_provider_id text DEFAULT NULL::text, p_recipients text[] DEFAULT NULL::text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
declare v_biz uuid;
begin
  select id into v_biz from sameday.businesses where slug = p_business_slug and is_active;
  if v_biz is null then raise exception 'No such business: %', p_business_slug; end if;

  update sameday.report_sends
     set sent_at = now(), provider_id = p_provider_id, recipients = p_recipients
   where business_id = v_biz and kind = p_kind and service_date = p_date;
end $function$;

CREATE OR REPLACE FUNCTION sameday.my_access()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'sameday', 'extensions', 'pg_temp'
AS $function$
  select coalesce(
    (select jsonb_build_object('role', a.role, 'business_id', a.business_id,
                               'is_admin', a.role in ('owner','admin'))
       from sameday.admins a where a.user_id = auth.uid() limit 1),
    jsonb_build_object('role', null, 'is_admin', false));
$function$;

CREATE OR REPLACE FUNCTION sameday.no_hard_delete_run_stop()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if old.route_stop_id is not null
     and coalesce(current_setting('app.allow_run_stop_delete', true), 'off') <> 'on' then
    raise exception
      'run_stop % came from the weekly pattern and cannot be deleted. Set status=skipped instead.', old.id
      using errcode = 'P0001';
  end if;
  return old;
end $function$;

CREATE OR REPLACE FUNCTION sameday.snap_fortnightly_anchor()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare v_base date;
begin
  if new.frequency <> 'fortnightly' then
    return new;
  end if;

  v_base := coalesce(new.anchor_date, new.active_from, current_date);

  -- move forward to the next date on the stop's own weekday
  if extract(isodow from v_base)::smallint <> new.weekday then
    v_base := v_base + ((new.weekday - extract(isodow from v_base)::int + 7) % 7);
  end if;

  new.anchor_date := v_base;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION sameday.touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin new.updated_at = now(); return new; end $function$;

CREATE TRIGGER run_stops_no_hard_delete BEFORE DELETE ON sameday.run_stops FOR EACH ROW EXECUTE FUNCTION no_hard_delete_run_stop();

CREATE TRIGGER drivers_touch BEFORE UPDATE ON sameday.drivers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER customers_touch BEFORE UPDATE ON sameday.customers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER vehicles_touch BEFORE UPDATE ON sameday.vehicles FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER routes_touch BEFORE UPDATE ON sameday.routes FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER route_stops_touch BEFORE UPDATE ON sameday.route_stops FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER run_days_touch BEFORE UPDATE ON sameday.run_days FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER run_stops_touch BEFORE UPDATE ON sameday.run_stops FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER drivers_deactivate_revokes_sessions AFTER UPDATE OF is_active ON sameday.drivers FOR EACH ROW EXECUTE FUNCTION deactivate_driver_sessions();

CREATE TRIGGER route_stops_snap_anchor BEFORE INSERT OR UPDATE ON sameday.route_stops FOR EACH ROW EXECUTE FUNCTION snap_fortnightly_anchor();

CREATE TRIGGER crew_touch BEFORE UPDATE ON sameday.crew FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER equipment_touch BEFORE UPDATE ON sameday.equipment FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER clean_tasks_touch BEFORE UPDATE ON sameday.clean_tasks FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

alter table sameday.admins enable row level security;

alter table sameday.alert_acks enable row level security;

alter table sameday.businesses enable row level security;

alter table sameday.calendar_exceptions enable row level security;

alter table sameday.clean_areas enable row level security;

alter table sameday.clean_checks enable row level security;

alter table sameday.clean_roster enable row level security;

alter table sameday.clean_tasks enable row level security;

alter table sameday.count_accounts enable row level security;

alter table sameday.count_entries enable row level security;

alter table sameday.count_export_keys enable row level security;

alter table sameday.count_items enable row level security;

alter table sameday.count_weeks enable row level security;

alter table sameday.crew enable row level security;

alter table sameday.crew_login_attempts enable row level security;

alter table sameday.crew_sessions enable row level security;

alter table sameday.customers enable row level security;

alter table sameday.driver_login_attempts enable row level security;

alter table sameday.driver_message_reads enable row level security;

alter table sameday.driver_messages enable row level security;

alter table sameday.driver_sessions enable row level security;

alter table sameday.drivers enable row level security;

alter table sameday.equipment enable row level security;

alter table sameday.import_batches enable row level security;

alter table sameday.invites enable row level security;

alter table sameday.report_recipients enable row level security;

alter table sameday.report_sends enable row level security;

alter table sameday.route_stops enable row level security;

alter table sameday.routes enable row level security;

alter table sameday.run_days enable row level security;

alter table sameday.run_stops enable row level security;

alter table sameday.stop_events enable row level security;

alter table sameday.vehicle_check_items enable row level security;

alter table sameday.vehicle_logs enable row level security;

alter table sameday.vehicles enable row level security;

create policy admins_self_or_admin on sameday.admins as PERMISSIVE for ALL to authenticated using (((user_id = auth.uid()) OR is_admin(business_id))) with check (is_admin(business_id));

create policy vehicle_check_items_admin_all on sameday.vehicle_check_items as PERMISSIVE for ALL to authenticated using (is_admin(business_id)) with check (is_admin(business_id));

create policy equipment_read on sameday.equipment as PERMISSIVE for SELECT to public using (is_staff(business_id));

create policy equipment_ins on sameday.equipment as PERMISSIVE for INSERT to public with check (is_staff(business_id));

create policy equipment_upd on sameday.equipment as PERMISSIVE for UPDATE to public using (is_staff(business_id)) with check (is_staff(business_id));

create policy clean_tasks_read on sameday.clean_tasks as PERMISSIVE for SELECT to public using (is_staff(business_id));

create policy clean_tasks_ins on sameday.clean_tasks as PERMISSIVE for INSERT to public with check (is_staff(business_id));

create policy clean_tasks_upd on sameday.clean_tasks as PERMISSIVE for UPDATE to public using (is_staff(business_id)) with check (is_staff(business_id));

create policy clean_roster_read on sameday.clean_roster as PERMISSIVE for SELECT to public using (is_staff(business_id));

create policy clean_checks_read on sameday.clean_checks as PERMISSIVE for SELECT to public using (is_staff(business_id));

create policy import_batches_admin_all on sameday.import_batches as PERMISSIVE for ALL to authenticated using (is_admin(business_id)) with check (is_admin(business_id));

create policy customers_staff_all on sameday.customers as PERMISSIVE for ALL to authenticated using (is_staff(business_id)) with check (is_staff(business_id));

create policy routes_staff_all on sameday.routes as PERMISSIVE for ALL to authenticated using (is_staff(business_id)) with check (is_staff(business_id));

create policy route_stops_staff_all on sameday.route_stops as PERMISSIVE for ALL to authenticated using (is_staff(business_id)) with check (is_staff(business_id));

create policy calendar_exceptions_staff_all on sameday.calendar_exceptions as PERMISSIVE for ALL to authenticated using (is_staff(business_id)) with check (is_staff(business_id));

create policy run_days_staff_all on sameday.run_days as PERMISSIVE for ALL to authenticated using (is_staff(business_id)) with check (is_staff(business_id));

create policy run_stops_staff_all on sameday.run_stops as PERMISSIVE for ALL to authenticated using (is_staff(business_id)) with check (is_staff(business_id));

create policy stop_events_staff_read on sameday.stop_events as PERMISSIVE for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM run_stops rs
  WHERE ((rs.id = stop_events.run_stop_id) AND is_staff(rs.business_id)))));

create policy drivers_staff_read on sameday.drivers as PERMISSIVE for SELECT to authenticated using (is_staff(business_id));

create policy drivers_admin_write on sameday.drivers as PERMISSIVE for INSERT to authenticated with check (is_admin(business_id));

create policy drivers_admin_update on sameday.drivers as PERMISSIVE for UPDATE to authenticated using (is_admin(business_id)) with check (is_admin(business_id));

create policy drivers_admin_delete on sameday.drivers as PERMISSIVE for DELETE to authenticated using (is_admin(business_id));

create policy vehicles_staff_read on sameday.vehicles as PERMISSIVE for SELECT to authenticated using (is_staff(business_id));

create policy vehicles_admin_write on sameday.vehicles as PERMISSIVE for INSERT to authenticated with check (is_admin(business_id));

create policy vehicles_admin_update on sameday.vehicles as PERMISSIVE for UPDATE to authenticated using (is_admin(business_id)) with check (is_admin(business_id));

create policy vehicles_admin_delete on sameday.vehicles as PERMISSIVE for DELETE to authenticated using (is_admin(business_id));

create policy vehicle_logs_staff_read on sameday.vehicle_logs as PERMISSIVE for SELECT to authenticated using (is_staff(business_id));

create policy vehicle_logs_admin_write on sameday.vehicle_logs as PERMISSIVE for ALL to authenticated using (is_admin(business_id)) with check (is_admin(business_id));

create policy businesses_staff_read on sameday.businesses as PERMISSIVE for SELECT to authenticated using (is_staff(id));

create policy businesses_admin_write on sameday.businesses as PERMISSIVE for ALL to authenticated using (is_admin(id)) with check (is_admin(id));

create policy driver_messages_staff on sameday.driver_messages as PERMISSIVE for ALL to authenticated using (is_staff(business_id)) with check (is_staff(business_id));

create policy driver_message_reads_staff on sameday.driver_message_reads as PERMISSIVE for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM driver_messages m
  WHERE ((m.id = driver_message_reads.message_id) AND is_staff(m.business_id)))));

create policy alert_acks_staff on sameday.alert_acks as PERMISSIVE for ALL to authenticated using (is_staff(business_id)) with check (is_staff(business_id));

create policy invites_admin on sameday.invites as PERMISSIVE for ALL to authenticated using (is_admin(business_id)) with check (is_admin(business_id));

create policy report_recipients_admin_all on sameday.report_recipients as PERMISSIVE for ALL to public using (is_admin(business_id)) with check (is_admin(business_id));

create policy report_sends_admin_read on sameday.report_sends as PERMISSIVE for SELECT to public using (is_admin(business_id));

create policy count_accounts_staff_read on sameday.count_accounts as PERMISSIVE for SELECT to public using (can_count(business_id));

create policy count_items_staff_read on sameday.count_items as PERMISSIVE for SELECT to public using (can_count(business_id));

create policy count_entries_staff_read on sameday.count_entries as PERMISSIVE for SELECT to public using (can_count(business_id));

create policy count_weeks_staff_read on sameday.count_weeks as PERMISSIVE for SELECT to public using (can_count(business_id));

create policy clean_areas_read on sameday.clean_areas as PERMISSIVE for SELECT to public using (is_staff(business_id));

create policy clean_areas_ins on sameday.clean_areas as PERMISSIVE for INSERT to public with check (is_staff(business_id));

create policy clean_areas_upd on sameday.clean_areas as PERMISSIVE for UPDATE to public using (is_staff(business_id)) with check (is_staff(business_id));

revoke all on all tables in schema sameday from anon, authenticated;

revoke all on all sequences in schema sameday from anon, authenticated;

revoke execute on all functions in schema sameday from public, anon, authenticated;

grant INSERT on sameday.businesses to authenticated;

grant SELECT on sameday.businesses to authenticated;

grant UPDATE on sameday.businesses to authenticated;

grant DELETE on sameday.businesses to authenticated;

grant TRUNCATE on sameday.businesses to authenticated;

grant REFERENCES on sameday.businesses to authenticated;

grant TRIGGER on sameday.businesses to authenticated;

grant INSERT on sameday.businesses to service_role;

grant SELECT on sameday.businesses to service_role;

grant UPDATE on sameday.businesses to service_role;

grant DELETE on sameday.businesses to service_role;

grant TRUNCATE on sameday.businesses to service_role;

grant REFERENCES on sameday.businesses to service_role;

grant TRIGGER on sameday.businesses to service_role;

grant INSERT on sameday.customers to authenticated;

grant SELECT on sameday.customers to authenticated;

grant UPDATE on sameday.customers to authenticated;

grant DELETE on sameday.customers to authenticated;

grant TRUNCATE on sameday.customers to authenticated;

grant REFERENCES on sameday.customers to authenticated;

grant TRIGGER on sameday.customers to authenticated;

grant INSERT on sameday.customers to service_role;

grant SELECT on sameday.customers to service_role;

grant UPDATE on sameday.customers to service_role;

grant DELETE on sameday.customers to service_role;

grant TRUNCATE on sameday.customers to service_role;

grant REFERENCES on sameday.customers to service_role;

grant TRIGGER on sameday.customers to service_role;

grant INSERT on sameday.vehicles to authenticated;

grant SELECT on sameday.vehicles to authenticated;

grant UPDATE on sameday.vehicles to authenticated;

grant DELETE on sameday.vehicles to authenticated;

grant TRUNCATE on sameday.vehicles to authenticated;

grant REFERENCES on sameday.vehicles to authenticated;

grant TRIGGER on sameday.vehicles to authenticated;

grant INSERT on sameday.vehicles to service_role;

grant SELECT on sameday.vehicles to service_role;

grant UPDATE on sameday.vehicles to service_role;

grant DELETE on sameday.vehicles to service_role;

grant TRUNCATE on sameday.vehicles to service_role;

grant REFERENCES on sameday.vehicles to service_role;

grant TRIGGER on sameday.vehicles to service_role;

grant INSERT on sameday.routes to authenticated;

grant SELECT on sameday.routes to authenticated;

grant UPDATE on sameday.routes to authenticated;

grant DELETE on sameday.routes to authenticated;

grant TRUNCATE on sameday.routes to authenticated;

grant REFERENCES on sameday.routes to authenticated;

grant TRIGGER on sameday.routes to authenticated;

grant INSERT on sameday.routes to service_role;

grant SELECT on sameday.routes to service_role;

grant UPDATE on sameday.routes to service_role;

grant DELETE on sameday.routes to service_role;

grant TRUNCATE on sameday.routes to service_role;

grant REFERENCES on sameday.routes to service_role;

grant TRIGGER on sameday.routes to service_role;

grant INSERT on sameday.route_stops to authenticated;

grant SELECT on sameday.route_stops to authenticated;

grant UPDATE on sameday.route_stops to authenticated;

grant DELETE on sameday.route_stops to authenticated;

grant TRUNCATE on sameday.route_stops to authenticated;

grant REFERENCES on sameday.route_stops to authenticated;

grant TRIGGER on sameday.route_stops to authenticated;

grant INSERT on sameday.route_stops to service_role;

grant SELECT on sameday.route_stops to service_role;

grant UPDATE on sameday.route_stops to service_role;

grant DELETE on sameday.route_stops to service_role;

grant TRUNCATE on sameday.route_stops to service_role;

grant REFERENCES on sameday.route_stops to service_role;

grant TRIGGER on sameday.route_stops to service_role;

grant INSERT on sameday.calendar_exceptions to authenticated;

grant SELECT on sameday.calendar_exceptions to authenticated;

grant UPDATE on sameday.calendar_exceptions to authenticated;

grant DELETE on sameday.calendar_exceptions to authenticated;

grant TRUNCATE on sameday.calendar_exceptions to authenticated;

grant REFERENCES on sameday.calendar_exceptions to authenticated;

grant TRIGGER on sameday.calendar_exceptions to authenticated;

grant INSERT on sameday.calendar_exceptions to service_role;

grant SELECT on sameday.calendar_exceptions to service_role;

grant UPDATE on sameday.calendar_exceptions to service_role;

grant DELETE on sameday.calendar_exceptions to service_role;

grant TRUNCATE on sameday.calendar_exceptions to service_role;

grant REFERENCES on sameday.calendar_exceptions to service_role;

grant TRIGGER on sameday.calendar_exceptions to service_role;

grant INSERT on sameday.run_days to authenticated;

grant SELECT on sameday.run_days to authenticated;

grant UPDATE on sameday.run_days to authenticated;

grant DELETE on sameday.run_days to authenticated;

grant TRUNCATE on sameday.run_days to authenticated;

grant REFERENCES on sameday.run_days to authenticated;

grant TRIGGER on sameday.run_days to authenticated;

grant INSERT on sameday.run_days to service_role;

grant SELECT on sameday.run_days to service_role;

grant UPDATE on sameday.run_days to service_role;

grant DELETE on sameday.run_days to service_role;

grant TRUNCATE on sameday.run_days to service_role;

grant REFERENCES on sameday.run_days to service_role;

grant TRIGGER on sameday.run_days to service_role;

grant INSERT on sameday.import_batches to authenticated;

grant SELECT on sameday.import_batches to authenticated;

grant UPDATE on sameday.import_batches to authenticated;

grant DELETE on sameday.import_batches to authenticated;

grant TRUNCATE on sameday.import_batches to authenticated;

grant REFERENCES on sameday.import_batches to authenticated;

grant TRIGGER on sameday.import_batches to authenticated;

grant INSERT on sameday.import_batches to service_role;

grant SELECT on sameday.import_batches to service_role;

grant UPDATE on sameday.import_batches to service_role;

grant DELETE on sameday.import_batches to service_role;

grant TRUNCATE on sameday.import_batches to service_role;

grant REFERENCES on sameday.import_batches to service_role;

grant TRIGGER on sameday.import_batches to service_role;

grant INSERT on sameday.driver_sessions to service_role;

grant SELECT on sameday.driver_sessions to service_role;

grant UPDATE on sameday.driver_sessions to service_role;

grant DELETE on sameday.driver_sessions to service_role;

grant TRUNCATE on sameday.driver_sessions to service_role;

grant REFERENCES on sameday.driver_sessions to service_role;

grant TRIGGER on sameday.driver_sessions to service_role;

grant INSERT on sameday.driver_login_attempts to service_role;

grant SELECT on sameday.driver_login_attempts to service_role;

grant UPDATE on sameday.driver_login_attempts to service_role;

grant DELETE on sameday.driver_login_attempts to service_role;

grant TRUNCATE on sameday.driver_login_attempts to service_role;

grant REFERENCES on sameday.driver_login_attempts to service_role;

grant TRIGGER on sameday.driver_login_attempts to service_role;

grant INSERT on sameday.drivers to service_role;

grant SELECT on sameday.drivers to service_role;

grant UPDATE on sameday.drivers to service_role;

grant DELETE on sameday.drivers to service_role;

grant TRUNCATE on sameday.drivers to service_role;

grant REFERENCES on sameday.drivers to service_role;

grant TRIGGER on sameday.drivers to service_role;

grant INSERT on sameday.drivers to authenticated;

grant DELETE on sameday.drivers to authenticated;

grant INSERT on sameday.run_stops to authenticated;

grant SELECT on sameday.run_stops to authenticated;

grant UPDATE on sameday.run_stops to authenticated;

grant DELETE on sameday.run_stops to authenticated;

grant TRUNCATE on sameday.run_stops to authenticated;

grant REFERENCES on sameday.run_stops to authenticated;

grant TRIGGER on sameday.run_stops to authenticated;

grant INSERT on sameday.run_stops to service_role;

grant SELECT on sameday.run_stops to service_role;

grant UPDATE on sameday.run_stops to service_role;

grant DELETE on sameday.run_stops to service_role;

grant TRUNCATE on sameday.run_stops to service_role;

grant REFERENCES on sameday.run_stops to service_role;

grant TRIGGER on sameday.run_stops to service_role;

grant SELECT on sameday.stop_events to authenticated;

grant TRUNCATE on sameday.stop_events to authenticated;

grant REFERENCES on sameday.stop_events to authenticated;

grant TRIGGER on sameday.stop_events to authenticated;

grant INSERT on sameday.stop_events to service_role;

grant SELECT on sameday.stop_events to service_role;

grant UPDATE on sameday.stop_events to service_role;

grant DELETE on sameday.stop_events to service_role;

grant TRUNCATE on sameday.stop_events to service_role;

grant REFERENCES on sameday.stop_events to service_role;

grant TRIGGER on sameday.stop_events to service_role;

grant INSERT on sameday.vehicle_logs to authenticated;

grant SELECT on sameday.vehicle_logs to authenticated;

grant UPDATE on sameday.vehicle_logs to authenticated;

grant DELETE on sameday.vehicle_logs to authenticated;

grant TRUNCATE on sameday.vehicle_logs to authenticated;

grant REFERENCES on sameday.vehicle_logs to authenticated;

grant TRIGGER on sameday.vehicle_logs to authenticated;

grant INSERT on sameday.vehicle_logs to service_role;

grant SELECT on sameday.vehicle_logs to service_role;

grant UPDATE on sameday.vehicle_logs to service_role;

grant DELETE on sameday.vehicle_logs to service_role;

grant TRUNCATE on sameday.vehicle_logs to service_role;

grant REFERENCES on sameday.vehicle_logs to service_role;

grant TRIGGER on sameday.vehicle_logs to service_role;

grant INSERT on sameday.vehicle_check_items to authenticated;

grant SELECT on sameday.vehicle_check_items to authenticated;

grant UPDATE on sameday.vehicle_check_items to authenticated;

grant DELETE on sameday.vehicle_check_items to authenticated;

grant TRUNCATE on sameday.vehicle_check_items to authenticated;

grant REFERENCES on sameday.vehicle_check_items to authenticated;

grant TRIGGER on sameday.vehicle_check_items to authenticated;

grant INSERT on sameday.vehicle_check_items to service_role;

grant SELECT on sameday.vehicle_check_items to service_role;

grant UPDATE on sameday.vehicle_check_items to service_role;

grant DELETE on sameday.vehicle_check_items to service_role;

grant TRUNCATE on sameday.vehicle_check_items to service_role;

grant REFERENCES on sameday.vehicle_check_items to service_role;

grant TRIGGER on sameday.vehicle_check_items to service_role;

grant INSERT on sameday.admins to authenticated;

grant SELECT on sameday.admins to authenticated;

grant UPDATE on sameday.admins to authenticated;

grant DELETE on sameday.admins to authenticated;

grant TRUNCATE on sameday.admins to authenticated;

grant REFERENCES on sameday.admins to authenticated;

grant TRIGGER on sameday.admins to authenticated;

grant INSERT on sameday.admins to service_role;

grant SELECT on sameday.admins to service_role;

grant UPDATE on sameday.admins to service_role;

grant DELETE on sameday.admins to service_role;

grant TRUNCATE on sameday.admins to service_role;

grant REFERENCES on sameday.admins to service_role;

grant TRIGGER on sameday.admins to service_role;

grant INSERT on sameday.report_recipients to authenticated;

grant SELECT on sameday.report_recipients to authenticated;

grant UPDATE on sameday.report_recipients to authenticated;

grant DELETE on sameday.report_recipients to authenticated;

grant TRUNCATE on sameday.report_recipients to authenticated;

grant REFERENCES on sameday.report_recipients to authenticated;

grant TRIGGER on sameday.report_recipients to authenticated;

grant INSERT on sameday.report_recipients to service_role;

grant SELECT on sameday.report_recipients to service_role;

grant UPDATE on sameday.report_recipients to service_role;

grant DELETE on sameday.report_recipients to service_role;

grant TRUNCATE on sameday.report_recipients to service_role;

grant REFERENCES on sameday.report_recipients to service_role;

grant TRIGGER on sameday.report_recipients to service_role;

grant INSERT on sameday.driver_messages to authenticated;

grant SELECT on sameday.driver_messages to authenticated;

grant UPDATE on sameday.driver_messages to authenticated;

grant DELETE on sameday.driver_messages to authenticated;

grant TRUNCATE on sameday.driver_messages to authenticated;

grant REFERENCES on sameday.driver_messages to authenticated;

grant TRIGGER on sameday.driver_messages to authenticated;

grant INSERT on sameday.driver_messages to service_role;

grant SELECT on sameday.driver_messages to service_role;

grant UPDATE on sameday.driver_messages to service_role;

grant DELETE on sameday.driver_messages to service_role;

grant TRUNCATE on sameday.driver_messages to service_role;

grant REFERENCES on sameday.driver_messages to service_role;

grant TRIGGER on sameday.driver_messages to service_role;

grant INSERT on sameday.driver_message_reads to authenticated;

grant SELECT on sameday.driver_message_reads to authenticated;

grant UPDATE on sameday.driver_message_reads to authenticated;

grant DELETE on sameday.driver_message_reads to authenticated;

grant TRUNCATE on sameday.driver_message_reads to authenticated;

grant REFERENCES on sameday.driver_message_reads to authenticated;

grant TRIGGER on sameday.driver_message_reads to authenticated;

grant INSERT on sameday.driver_message_reads to service_role;

grant SELECT on sameday.driver_message_reads to service_role;

grant UPDATE on sameday.driver_message_reads to service_role;

grant DELETE on sameday.driver_message_reads to service_role;

grant TRUNCATE on sameday.driver_message_reads to service_role;

grant REFERENCES on sameday.driver_message_reads to service_role;

grant TRIGGER on sameday.driver_message_reads to service_role;

grant INSERT on sameday.alert_acks to authenticated;

grant SELECT on sameday.alert_acks to authenticated;

grant UPDATE on sameday.alert_acks to authenticated;

grant DELETE on sameday.alert_acks to authenticated;

grant TRUNCATE on sameday.alert_acks to authenticated;

grant REFERENCES on sameday.alert_acks to authenticated;

grant TRIGGER on sameday.alert_acks to authenticated;

grant INSERT on sameday.alert_acks to service_role;

grant SELECT on sameday.alert_acks to service_role;

grant UPDATE on sameday.alert_acks to service_role;

grant DELETE on sameday.alert_acks to service_role;

grant TRUNCATE on sameday.alert_acks to service_role;

grant REFERENCES on sameday.alert_acks to service_role;

grant TRIGGER on sameday.alert_acks to service_role;

grant INSERT on sameday.invites to authenticated;

grant SELECT on sameday.invites to authenticated;

grant UPDATE on sameday.invites to authenticated;

grant DELETE on sameday.invites to authenticated;

grant TRUNCATE on sameday.invites to authenticated;

grant REFERENCES on sameday.invites to authenticated;

grant TRIGGER on sameday.invites to authenticated;

grant INSERT on sameday.invites to service_role;

grant SELECT on sameday.invites to service_role;

grant UPDATE on sameday.invites to service_role;

grant DELETE on sameday.invites to service_role;

grant TRUNCATE on sameday.invites to service_role;

grant REFERENCES on sameday.invites to service_role;

grant TRIGGER on sameday.invites to service_role;

grant INSERT on sameday.report_sends to authenticated;

grant SELECT on sameday.report_sends to authenticated;

grant UPDATE on sameday.report_sends to authenticated;

grant DELETE on sameday.report_sends to authenticated;

grant TRUNCATE on sameday.report_sends to authenticated;

grant REFERENCES on sameday.report_sends to authenticated;

grant TRIGGER on sameday.report_sends to authenticated;

grant INSERT on sameday.report_sends to service_role;

grant SELECT on sameday.report_sends to service_role;

grant UPDATE on sameday.report_sends to service_role;

grant DELETE on sameday.report_sends to service_role;

grant TRUNCATE on sameday.report_sends to service_role;

grant REFERENCES on sameday.report_sends to service_role;

grant TRIGGER on sameday.report_sends to service_role;

grant SELECT on sameday.count_accounts to authenticated;

grant TRUNCATE on sameday.count_accounts to authenticated;

grant REFERENCES on sameday.count_accounts to authenticated;

grant TRIGGER on sameday.count_accounts to authenticated;

grant INSERT on sameday.count_accounts to service_role;

grant SELECT on sameday.count_accounts to service_role;

grant UPDATE on sameday.count_accounts to service_role;

grant DELETE on sameday.count_accounts to service_role;

grant TRUNCATE on sameday.count_accounts to service_role;

grant REFERENCES on sameday.count_accounts to service_role;

grant TRIGGER on sameday.count_accounts to service_role;

grant SELECT on sameday.count_items to authenticated;

grant TRUNCATE on sameday.count_items to authenticated;

grant REFERENCES on sameday.count_items to authenticated;

grant TRIGGER on sameday.count_items to authenticated;

grant INSERT on sameday.count_items to service_role;

grant SELECT on sameday.count_items to service_role;

grant UPDATE on sameday.count_items to service_role;

grant DELETE on sameday.count_items to service_role;

grant TRUNCATE on sameday.count_items to service_role;

grant REFERENCES on sameday.count_items to service_role;

grant TRIGGER on sameday.count_items to service_role;

grant SELECT on sameday.count_entries to authenticated;

grant TRUNCATE on sameday.count_entries to authenticated;

grant REFERENCES on sameday.count_entries to authenticated;

grant TRIGGER on sameday.count_entries to authenticated;

grant INSERT on sameday.count_entries to service_role;

grant SELECT on sameday.count_entries to service_role;

grant UPDATE on sameday.count_entries to service_role;

grant DELETE on sameday.count_entries to service_role;

grant TRUNCATE on sameday.count_entries to service_role;

grant REFERENCES on sameday.count_entries to service_role;

grant TRIGGER on sameday.count_entries to service_role;

grant SELECT on sameday.count_weeks to authenticated;

grant TRUNCATE on sameday.count_weeks to authenticated;

grant REFERENCES on sameday.count_weeks to authenticated;

grant TRIGGER on sameday.count_weeks to authenticated;

grant INSERT on sameday.count_weeks to service_role;

grant SELECT on sameday.count_weeks to service_role;

grant UPDATE on sameday.count_weeks to service_role;

grant DELETE on sameday.count_weeks to service_role;

grant TRUNCATE on sameday.count_weeks to service_role;

grant REFERENCES on sameday.count_weeks to service_role;

grant TRIGGER on sameday.count_weeks to service_role;

grant INSERT on sameday.count_export_keys to service_role;

grant SELECT on sameday.count_export_keys to service_role;

grant UPDATE on sameday.count_export_keys to service_role;

grant DELETE on sameday.count_export_keys to service_role;

grant TRUNCATE on sameday.count_export_keys to service_role;

grant REFERENCES on sameday.count_export_keys to service_role;

grant TRIGGER on sameday.count_export_keys to service_role;

grant INSERT on sameday.crew to service_role;

grant SELECT on sameday.crew to service_role;

grant UPDATE on sameday.crew to service_role;

grant DELETE on sameday.crew to service_role;

grant TRUNCATE on sameday.crew to service_role;

grant REFERENCES on sameday.crew to service_role;

grant TRIGGER on sameday.crew to service_role;

grant INSERT on sameday.crew_sessions to service_role;

grant SELECT on sameday.crew_sessions to service_role;

grant UPDATE on sameday.crew_sessions to service_role;

grant DELETE on sameday.crew_sessions to service_role;

grant TRUNCATE on sameday.crew_sessions to service_role;

grant REFERENCES on sameday.crew_sessions to service_role;

grant TRIGGER on sameday.crew_sessions to service_role;

grant INSERT on sameday.crew_login_attempts to service_role;

grant SELECT on sameday.crew_login_attempts to service_role;

grant UPDATE on sameday.crew_login_attempts to service_role;

grant DELETE on sameday.crew_login_attempts to service_role;

grant TRUNCATE on sameday.crew_login_attempts to service_role;

grant REFERENCES on sameday.crew_login_attempts to service_role;

grant TRIGGER on sameday.crew_login_attempts to service_role;

grant INSERT on sameday.clean_areas to authenticated;

grant SELECT on sameday.clean_areas to authenticated;

grant UPDATE on sameday.clean_areas to authenticated;

grant DELETE on sameday.clean_areas to authenticated;

grant TRUNCATE on sameday.clean_areas to authenticated;

grant REFERENCES on sameday.clean_areas to authenticated;

grant TRIGGER on sameday.clean_areas to authenticated;

grant INSERT on sameday.clean_areas to service_role;

grant SELECT on sameday.clean_areas to service_role;

grant UPDATE on sameday.clean_areas to service_role;

grant DELETE on sameday.clean_areas to service_role;

grant TRUNCATE on sameday.clean_areas to service_role;

grant REFERENCES on sameday.clean_areas to service_role;

grant TRIGGER on sameday.clean_areas to service_role;

grant INSERT on sameday.equipment to authenticated;

grant SELECT on sameday.equipment to authenticated;

grant UPDATE on sameday.equipment to authenticated;

grant DELETE on sameday.equipment to authenticated;

grant TRUNCATE on sameday.equipment to authenticated;

grant REFERENCES on sameday.equipment to authenticated;

grant TRIGGER on sameday.equipment to authenticated;

grant INSERT on sameday.equipment to service_role;

grant SELECT on sameday.equipment to service_role;

grant UPDATE on sameday.equipment to service_role;

grant DELETE on sameday.equipment to service_role;

grant TRUNCATE on sameday.equipment to service_role;

grant REFERENCES on sameday.equipment to service_role;

grant TRIGGER on sameday.equipment to service_role;

grant INSERT on sameday.clean_tasks to authenticated;

grant SELECT on sameday.clean_tasks to authenticated;

grant UPDATE on sameday.clean_tasks to authenticated;

grant DELETE on sameday.clean_tasks to authenticated;

grant TRUNCATE on sameday.clean_tasks to authenticated;

grant REFERENCES on sameday.clean_tasks to authenticated;

grant TRIGGER on sameday.clean_tasks to authenticated;

grant INSERT on sameday.clean_tasks to service_role;

grant SELECT on sameday.clean_tasks to service_role;

grant UPDATE on sameday.clean_tasks to service_role;

grant DELETE on sameday.clean_tasks to service_role;

grant TRUNCATE on sameday.clean_tasks to service_role;

grant REFERENCES on sameday.clean_tasks to service_role;

grant TRIGGER on sameday.clean_tasks to service_role;

grant INSERT on sameday.clean_roster to authenticated;

grant SELECT on sameday.clean_roster to authenticated;

grant UPDATE on sameday.clean_roster to authenticated;

grant DELETE on sameday.clean_roster to authenticated;

grant TRUNCATE on sameday.clean_roster to authenticated;

grant REFERENCES on sameday.clean_roster to authenticated;

grant TRIGGER on sameday.clean_roster to authenticated;

grant INSERT on sameday.clean_roster to service_role;

grant SELECT on sameday.clean_roster to service_role;

grant UPDATE on sameday.clean_roster to service_role;

grant DELETE on sameday.clean_roster to service_role;

grant TRUNCATE on sameday.clean_roster to service_role;

grant REFERENCES on sameday.clean_roster to service_role;

grant TRIGGER on sameday.clean_roster to service_role;

grant INSERT on sameday.clean_checks to authenticated;

grant SELECT on sameday.clean_checks to authenticated;

grant UPDATE on sameday.clean_checks to authenticated;

grant DELETE on sameday.clean_checks to authenticated;

grant TRUNCATE on sameday.clean_checks to authenticated;

grant REFERENCES on sameday.clean_checks to authenticated;

grant TRIGGER on sameday.clean_checks to authenticated;

grant INSERT on sameday.clean_checks to service_role;

grant SELECT on sameday.clean_checks to service_role;

grant UPDATE on sameday.clean_checks to service_role;

grant DELETE on sameday.clean_checks to service_role;

grant TRUNCATE on sameday.clean_checks to service_role;

grant REFERENCES on sameday.clean_checks to service_role;

grant TRIGGER on sameday.clean_checks to service_role;

grant SELECT (business_id) on sameday.drivers to authenticated;

grant SELECT (created_at) on sameday.drivers to authenticated;

grant SELECT (display_name) on sameday.drivers to authenticated;

grant UPDATE (display_name) on sameday.drivers to authenticated;

grant SELECT (id) on sameday.drivers to authenticated;

grant SELECT (is_active) on sameday.drivers to authenticated;

grant UPDATE (is_active) on sameday.drivers to authenticated;

grant SELECT (locked_until) on sameday.drivers to authenticated;

grant UPDATE (locked_until) on sameday.drivers to authenticated;

grant SELECT (phone) on sameday.drivers to authenticated;

grant UPDATE (phone) on sameday.drivers to authenticated;

grant SELECT (sort_order) on sameday.drivers to authenticated;

grant UPDATE (sort_order) on sameday.drivers to authenticated;

grant SELECT (updated_at) on sameday.drivers to authenticated;

grant execute on function sameday.no_hard_delete_run_stop() to authenticated;

grant execute on function sameday.no_hard_delete_run_stop() to service_role;

grant execute on function sameday.touch_updated_at() to authenticated;

grant execute on function sameday.touch_updated_at() to service_role;

grant execute on function sameday.is_admin(uuid) to authenticated;

grant execute on function sameday.is_admin(uuid) to service_role;

grant execute on function sameday.admin_set_driver_pin(uuid,text) to authenticated;

grant execute on function sameday.admin_set_driver_pin(uuid,text) to service_role;

grant execute on function sameday.admin_revoke_driver_sessions(uuid) to authenticated;

grant execute on function sameday.admin_revoke_driver_sessions(uuid) to service_role;

grant execute on function sameday.deactivate_driver_sessions() to authenticated;

grant execute on function sameday.deactivate_driver_sessions() to service_role;

grant execute on function sameday.clean_period_next(text,date) to authenticated;

grant execute on function sameday.clean_period_next(text,date) to service_role;

grant execute on function sameday.clean_task_showing(text,smallint[],smallint,smallint,date) to authenticated;

grant execute on function sameday.clean_task_showing(text,smallint[],smallint,smallint,date) to service_role;

grant execute on function sameday.clean_assignee(uuid,uuid,uuid,date) to service_role;

grant execute on function sameday.admin_list_people() to authenticated;

grant execute on function sameday.admin_list_people() to service_role;

grant execute on function sameday.apply_invite(text) to authenticated;

grant execute on function sameday.apply_invite(text) to service_role;

grant execute on function sameday.import_match_customer(uuid,jsonb) to authenticated;

grant execute on function sameday.import_match_customer(uuid,jsonb) to service_role;

grant execute on function sameday.biz_today(uuid) to authenticated;

grant execute on function sameday.biz_today(uuid) to service_role;

grant execute on function sameday.driver_from_token(text) to authenticated;

grant execute on function sameday.driver_from_token(text) to service_role;

grant execute on function sameday.driver_inbox(text) to authenticated;

grant execute on function sameday.driver_inbox(text) to service_role;

grant execute on function sameday.driver_inbox(text) to anon;

grant execute on function sameday.driver_ack_message(text,uuid,text) to authenticated;

grant execute on function sameday.driver_ack_message(text,uuid,text) to service_role;

grant execute on function sameday.driver_ack_message(text,uuid,text) to anon;

grant execute on function sameday.admin_message_status(uuid) to authenticated;

grant execute on function sameday.admin_message_status(uuid) to service_role;

grant execute on function sameday.driver_logout(text) to authenticated;

grant execute on function sameday.driver_logout(text) to service_role;

grant execute on function sameday.driver_logout(text) to anon;

grant execute on function sameday.driver_close_vehicle_log(text,integer) to authenticated;

grant execute on function sameday.driver_close_vehicle_log(text,integer) to service_role;

grant execute on function sameday.driver_close_vehicle_log(text,integer) to anon;

grant execute on function sameday.ensure_run_day(uuid,date) to authenticated;

grant execute on function sameday.ensure_run_day(uuid,date) to service_role;

grant execute on function sameday.driver_vehicle_options(text) to authenticated;

grant execute on function sameday.driver_vehicle_options(text) to service_role;

grant execute on function sameday.driver_vehicle_options(text) to anon;

grant execute on function sameday.driver_mark_stop(text,uuid,text,text,text,uuid,timestamp with time zone) to authenticated;

grant execute on function sameday.driver_mark_stop(text,uuid,text,text,text,uuid,timestamp with time zone) to service_role;

grant execute on function sameday.driver_mark_stop(text,uuid,text,text,text,uuid,timestamp with time zone) to anon;

grant execute on function sameday.driver_undo_stop(text,uuid,uuid) to authenticated;

grant execute on function sameday.driver_undo_stop(text,uuid,uuid) to service_role;

grant execute on function sameday.driver_undo_stop(text,uuid,uuid) to anon;

grant execute on function sameday.grant_admin_on_confirm() to authenticated;

grant execute on function sameday.grant_admin_on_confirm() to service_role;

grant execute on function sameday._count_key_business(text) to service_role;

grant execute on function sameday.admin_driver_sessions(uuid) to authenticated;

grant execute on function sameday.admin_driver_sessions(uuid) to service_role;

grant execute on function sameday.admin_create_driver(uuid,text,text,text) to authenticated;

grant execute on function sameday.admin_create_driver(uuid,text,text,text) to service_role;

grant execute on function sameday.admin_remove_route_stop(uuid) to authenticated;

grant execute on function sameday.admin_remove_route_stop(uuid) to service_role;

grant execute on function sameday.snap_fortnightly_anchor() to authenticated;

grant execute on function sameday.snap_fortnightly_anchor() to service_role;

grant execute on function sameday.driver_login(text,uuid,text,text) to authenticated;

grant execute on function sameday.driver_login(text,uuid,text,text) to service_role;

grant execute on function sameday.driver_login(text,uuid,text,text) to anon;

grant execute on function sameday.driver_mark_loaded(text,uuid,boolean,uuid,timestamp with time zone) to authenticated;

grant execute on function sameday.driver_mark_loaded(text,uuid,boolean,uuid,timestamp with time zone) to service_role;

grant execute on function sameday.driver_mark_loaded(text,uuid,boolean,uuid,timestamp with time zone) to anon;

grant execute on function sameday.list_drivers_for_picker(text) to authenticated;

grant execute on function sameday.list_drivers_for_picker(text) to service_role;

grant execute on function sameday.list_drivers_for_picker(text) to anon;

grant execute on function sameday.driver_today(text,date) to authenticated;

grant execute on function sameday.driver_today(text,date) to service_role;

grant execute on function sameday.driver_today(text,date) to anon;

grant execute on function sameday.import_customers_plan(uuid,jsonb) to authenticated;

grant execute on function sameday.import_customers_plan(uuid,jsonb) to service_role;

grant execute on function sameday.ack_alert(uuid,text,text,text,integer) to authenticated;

grant execute on function sameday.ack_alert(uuid,text,text,text,integer) to service_role;

grant execute on function sameday.driver_start_vehicle_log(text,uuid,integer,jsonb,boolean,text,boolean) to authenticated;

grant execute on function sameday.driver_start_vehicle_log(text,uuid,integer,jsonb,boolean,text,boolean) to service_role;

grant execute on function sameday.driver_start_vehicle_log(text,uuid,integer,jsonb,boolean,text,boolean) to anon;

grant execute on function sameday._count_staff_name(text) to service_role;

grant execute on function sameday.import_customers_apply(uuid,jsonb,text) to authenticated;

grant execute on function sameday.import_customers_apply(uuid,jsonb,text) to service_role;

grant execute on function sameday.is_staff(uuid) to authenticated;

grant execute on function sameday.is_staff(uuid) to service_role;

grant execute on function sameday.my_access() to authenticated;

grant execute on function sameday.my_access() to service_role;

grant execute on function sameday.live_alert_acks(uuid) to authenticated;

grant execute on function sameday.live_alert_acks(uuid) to service_role;

grant execute on function sameday.daily_report(text,date) to authenticated;

grant execute on function sameday.daily_report(text,date) to service_role;

grant execute on function sameday.claim_report_send(text,date,text,interval) to service_role;

grant execute on function sameday.mark_report_sent(text,date,text,text,text[]) to service_role;

grant execute on function sameday._count_monday(date) to service_role;

grant execute on function sameday.counts_export(text,date,date) to authenticated;

grant execute on function sameday.counts_export(text,date,date) to service_role;

grant execute on function sameday.counts_export(text,date,date) to anon;

grant execute on function sameday.counts_mark_collected(text,date,text) to authenticated;

grant execute on function sameday.counts_mark_collected(text,date,text) to service_role;

grant execute on function sameday.counts_mark_collected(text,date,text) to anon;

grant execute on function sameday.can_count(uuid) to authenticated;

grant execute on function sameday.can_count(uuid) to service_role;

grant execute on function sameday.counts_reopen_week(text,date) to authenticated;

grant execute on function sameday.counts_reopen_week(text,date) to service_role;

grant execute on function sameday.counts_save(uuid,date,integer,text) to authenticated;

grant execute on function sameday.counts_save(uuid,date,integer,text) to service_role;

grant execute on function sameday.counts_finish_week(text,date,text) to authenticated;

grant execute on function sameday.counts_finish_week(text,date,text) to service_role;

grant execute on function sameday.admin_set_role(uuid,text) to authenticated;

grant execute on function sameday.admin_set_role(uuid,text) to service_role;

grant execute on function sameday.clean_period_start(text,date) to authenticated;

grant execute on function sameday.clean_period_start(text,date) to service_role;

grant execute on function sameday._clean_day(uuid,date,uuid) to service_role;

grant execute on function sameday.crew_from_token(text) to service_role;

grant execute on function sameday._office_name() to service_role;

grant execute on function sameday.crew_logout(text) to authenticated;

grant execute on function sameday.crew_logout(text) to service_role;

grant execute on function sameday.crew_logout(text) to anon;

grant execute on function sameday.clean_office_uncheck(uuid) to authenticated;

grant execute on function sameday.clean_office_uncheck(uuid) to service_role;

grant execute on function sameday.crew_picker(text) to authenticated;

grant execute on function sameday.crew_picker(text) to service_role;

grant execute on function sameday.crew_picker(text) to anon;

grant execute on function sameday.crew_login(text,uuid,text,text) to authenticated;

grant execute on function sameday.crew_login(text,uuid,text,text) to service_role;

grant execute on function sameday.crew_login(text,uuid,text,text) to anon;

grant execute on function sameday.crew_today(text,boolean) to authenticated;

grant execute on function sameday.crew_today(text,boolean) to service_role;

grant execute on function sameday.crew_today(text,boolean) to anon;

grant execute on function sameday.crew_check(text,uuid,text,text) to authenticated;

grant execute on function sameday.crew_check(text,uuid,text,text) to service_role;

grant execute on function sameday.crew_check(text,uuid,text,text) to anon;

grant execute on function sameday.crew_uncheck(text,uuid) to authenticated;

grant execute on function sameday.crew_uncheck(text,uuid) to service_role;

grant execute on function sameday.crew_uncheck(text,uuid) to anon;

grant execute on function sameday.clean_board(text,date) to authenticated;

grant execute on function sameday.clean_board(text,date) to service_role;

grant execute on function sameday.clean_office_check(uuid,date,text,text) to authenticated;

grant execute on function sameday.clean_office_check(uuid,date,text,text) to service_role;

grant execute on function sameday.clean_resolve(uuid,text) to authenticated;

grant execute on function sameday.clean_resolve(uuid,text) to service_role;

grant execute on function sameday.clean_roster_set(uuid,uuid,text,date,uuid) to authenticated;

grant execute on function sameday.clean_roster_set(uuid,uuid,text,date,uuid) to service_role;

grant execute on function sameday.clean_maintenance(text) to authenticated;

grant execute on function sameday.clean_maintenance(text) to service_role;

grant execute on function sameday.admin_crew_list(text) to authenticated;

grant execute on function sameday.admin_crew_list(text) to service_role;

grant execute on function sameday.admin_create_crew(text,text,text,text) to authenticated;

grant execute on function sameday.admin_create_crew(text,text,text,text) to service_role;

grant execute on function sameday.admin_set_crew_pin(uuid,text) to authenticated;

grant execute on function sameday.admin_set_crew_pin(uuid,text) to service_role;

grant execute on function sameday.admin_update_crew(uuid,text,text,boolean) to authenticated;

grant execute on function sameday.admin_update_crew(uuid,text,text,boolean) to service_role;

grant execute on function sameday.driver_finish_run(text,uuid) to authenticated;

grant execute on function sameday.driver_finish_run(text,uuid) to service_role;

grant execute on function sameday.driver_finish_run(text,uuid) to anon;

grant usage, select on all sequences in schema sameday to service_role;
