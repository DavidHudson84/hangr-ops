-- 0121: some texts go to every customer, never held back to measure results (David, 16 Dec 2026):
-- the day-1 welcome, the day-7 Dr Drapes intro and the $200 draw winner (the draw and free order already
-- passed p_control = false). sms_templates.no_holdback marks them; queue_sms honours it whenever the caller
-- leaves p_control blank. Opt-outs and do-not-contact still apply.

alter table public.sms_templates add column if not exists no_holdback boolean not null default false;
update public.sms_templates set no_holdback = true
 where key in ('01_welcome', '02_drdrapes_intro', 'loyalty_draw_winner', 'loyalty_free_order');

create or replace function app.queue_sms(p_org uuid, p_customer uuid, p_template text, p_body text, p_category text,
  p_marketing boolean, p_campaign uuid, p_when timestamptz, p_extra jsonb default '{}'::jsonb,
  p_control boolean default null, p_status text default 'queued')
returns text language plpgsql security definer set search_path = public, app as $$
declare c customers; st stores; s sms_settings; body text; mob text; v_status text := p_status; v_err text; v_ctl boolean;
        v_nohold boolean := false;
begin
  select * into s from sms_settings where org_id = p_org;
  select * into c from customers where id = p_customer;
  select * into st from stores where id = c.store_id;
  mob := au_mobile(c.mobile);
  if p_template is not null then
    select coalesce(t.no_holdback, false) into v_nohold from sms_templates t where t.org_id = p_org and t.key = p_template;
  end if;
  if p_body is null then select t.body into p_body from sms_templates t where t.org_id = p_org and t.key = p_template and t.active; end if;
  if p_body is null then raise exception 'template % missing or inactive', p_template; end if;
  body := app.with_footer(app.with_intro(app.render(p_body, c, st.name, p_extra), s.header), s.footer);
  if mob is null then return 'no_mobile'; end if;
  if exists (select 1 from sms_suppression x where x.org_id = p_org and x.mobile = mob) then v_status := 'suppressed'; v_err := 'opted out'; end if;
  if p_marketing and v_err is null then
    if c.is_commercial then return 'commercial'; end if;
    if exists (select 1 from do_not_contact d where d.org_id = p_org and d.customer_id = c.id) then v_status := 'suppressed'; v_err := 'do not contact'; end if;
  end if;
  v_ctl := coalesce(p_control, p_marketing and not coalesce(v_nohold, false) and (random() * 100 < s.control_pct));
  if v_ctl and v_err is null then v_status := 'held'; end if;
  insert into sms_sends(org_id, store_id, customer_id, campaign_id, category, template_key, mobile, body, is_marketing, is_control, status, scheduled_for, error)
  values (p_org, c.store_id, c.id, p_campaign, p_category, p_template, mob, body, p_marketing, v_ctl and v_err is null, v_status, p_when, v_err);
  return v_status;
end $$;
