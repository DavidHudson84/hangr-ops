-- MDC stock register seed (16 Dec 2026), from 12 months of supplier invoices in accounts@. Re-runnable.
do $$
declare b uuid := 'b7d18d8b-aa7c-4dd8-a37a-4ced75748239'; fac uuid;
begin
insert into sameday.stock_locations (business_id, code, name, kind, sort) values
  (b,'factory','Factory (South Kingsville)','factory',0),
  (b,'sth_kingsville','South Kingsville counter','store',1),
  (b,'albert_park','Albert Park','store',2),
  (b,'seddon','Seddon','store',3),
  (b,'werribee','Werribee','store',4),
  (b,'butler','The Butler','store',5)
on conflict (business_id, code) do nothing;
select id into fac from sameday.stock_locations where business_id = b and code = 'factory';

insert into sameday.stock_settings (business_id, hangr_org_id, buyer_name, buyer_email, buyer_phone, deliver_to, business_name)
values (b, 'ac49e05b-ba30-4e0e-922d-b3556025cb48', 'Annalise Hudson', 'annalise@hudsongroup.com.au', '(03) 9399 4700',
        'Master Dry Cleaners, 78 New St, South Kingsville VIC 3015', 'Master Dry Cleaners')
on conflict (business_id) do nothing;

insert into sameday.stock_suppliers (business_id, name, rep_name, email, mobile, phone, order_method, online_url, notes) values
  (b,'Stelco Chemicals','Customer service','customerservice@stelcochem.com',null,'03 9757 3100','email',null,'Denise Chen (dchen@) does statements; accounts@stelcochem.com for urgent. Closed over Christmas.'),
  (b,'Spencer Systems',null,'admin@spencersystems.com.au',null,'02 9679 1244','email',null,null),
  (b,'UDS Pty Ltd','David Milroy','consumables@udcs.com.au',null,'02 9688 2022','email',null,null),
  (b,'Make Your Mark (Thermopatch)',null,null,null,null,'phone',null,'Formerly Thermopatch, Moorabbin. Annalise orders ink by text or phone every 3-4 months. Add the rep''s mobile to order by text.'),
  (b,'Thurlby Herb Farm',null,'sales@thurlbyherb.com.au',null,'08 9840 1249','online','https://www.thurlbyherb.com.au/','Ordered online; can ship direct to a store.'),
  (b,'The Sneaker Laundry','Eugene','info@thesneakerlaundry.com.au','0411845767',null,'online','https://thesneakerlaundry.com.au/','Wholesale discount code GOLDWHOLESALE50 at checkout.'),
  (b,'Chempower','George Badrous','George@chempower.com.au',null,null,'email',null,'Laundry chemicals.')
on conflict (business_id, name) do nothing;

insert into sameday.stock_items (business_id, name, category, supplier_id, supplier_code, pack, unit_cost, sell_price, sort)
select b, v.name, v.cat, (select id from sameday.stock_suppliers where business_id = b and name = v.sup), v.code, v.pack, v.cost, v.sell, v.sort
from (values
  -- dry cleaning chemicals
  ('Perclean (perc) 10 L','Chemicals','Stelco Chemicals','PERC/10','10 L drum',80.00,null::numeric,1),
  ('Perc Super 10 L','Chemicals','Stelco Chemicals','PERCSUP/10','10 L',64.00,null,2),
  ('Hydrocarbon 2000 20 L','Chemicals','Stelco Chemicals','HC2000/20','20 L',136.40,null,3),
  ('Eco Fresh 20 L','Chemicals','Stelco Chemicals','ECOFRE/20','20 L',93.60,null,4),
  ('Freshtex 20 L','Chemicals','Stelco Chemicals','FRETEX/20','20 L',247.47,null,5),
  ('Springfresh 20 L','Chemicals','Stelco Chemicals','SPRFRE/20','20 L',196.60,null,6),
  ('Supreme+ 20 L','Chemicals','Stelco Chemicals','SUPPLU/20','20 L',226.82,null,7),
  ('Stelco Conditioner 20 L (wet clean)','Chemicals','Stelco Chemicals','WETCON/20','20 L',218.88,null,8),
  ('Stelco Gentle Wash 20 L (wet clean)','Chemicals','Stelco Chemicals','WETDEL/20','20 L',218.88,null,9),
  ('Stelco Rapid Wash 20 L (wet clean)','Chemicals','Stelco Chemicals','WETEXP/20','20 L',218.88,null,10),
  ('Triple Seven 5 L','Chemicals','Stelco Chemicals','TRIPLE 7/5','5 L',87.06,null,11),
  ('Tonsil powder 25 kg','Chemicals','Stelco Chemicals','TNSILPDR/25','25 kg',152.70,null,12),
  ('Oily Type Paint Remover 5 L','Chemicals','Stelco Chemicals','OTPR/5','5 L',59.48,null,13),
  ('Blood Remover 20 L','Chemicals','Stelco Chemicals','BLOOD/20','20 L',98.74,null,14),
  ('Silk Finish S 5 L','Chemicals','Stelco Chemicals','SFINS/5','5 L',47.09,null,15),
  ('DL Citrosan 5 L','Chemicals','Stelco Chemicals','DLCITROSAN/5','5 L',15.02,null,16),
  ('Lanadol Aktiv','Chemicals','Spencer Systems',null,null,null,null,17),
  ('Clip Combi','Chemicals','Spencer Systems',null,null,null,null,18),
  ('StaticGo','Chemicals','Spencer Systems',null,null,null,null,19),
  ('Sprayway Fast powder spot remover','Chemicals','Spencer Systems',null,null,null,null,20),
  ('ACHEM PSR powdered DC fluid','Chemicals','UDS Pty Ltd',null,null,null,null,21),
  ('Aqua waterproofing spray','Chemicals','UDS Pty Ltd',null,null,null,null,22),
  -- hangers
  ('Coat hanger silver 16"','Hangers','Stelco Chemicals','COATH-SILV16"','Carton',47.00,null,1),
  ('Metal hanger with strut 16" gold','Hangers','Stelco Chemicals','COATH-TR16"','Carton',66.00,null,2),
  ('Shirt hanger 18" white','Hangers','Stelco Chemicals','COATH-SH18"','Carton',46.00,null,3),
  ('Blue suit hangers','Hangers','Spencer Systems','BSH2.2','Box of 500',55.00,null,4),
  ('White shirt hangers','Hangers','Spencer Systems','WSHIRT1.8','Box of 500',49.00,null,5),
  ('Foam shoulder guards','Hangers','Stelco Chemicals','SHOGUARDS','Box of 500',30.00,null,6),
  ('Cardboard shoulder guards','Hangers','Stelco Chemicals','SHOCARD','Box',65.00,null,7),
  -- packaging
  ('Polythene 40" gussetted','Packaging','Stelco Chemicals','POLY 40"G','Roll',58.00,null,1),
  ('Polythene 72" gussetted','Packaging','Stelco Chemicals','POLY 72"G','Roll',58.00,null,2),
  ('Albert Park printed poly','Packaging','Stelco Chemicals','POLYALBPAKCONG','Roll',88.00,null,3),
  ('Blanket bags','Packaging','Stelco Chemicals','BLANKBAG/200','Pack of 200',66.00,null,4),
  ('Valet bags','Packaging','Stelco Chemicals','LAUBAG','Carton of 500',77.00,null,5),
  ('Tissue paper','Packaging','Spencer Systems','TU1WH','Pack of 960',89.90,null,6),
  -- wedding gown
  ('Gown box: archival treasure box','Wedding gown','Spencer Systems','30TWNP','Pack of 5',339.00,null,1),
  ('Gown box: traditional archival box','Wedding gown','Spencer Systems','30WNP','Pack of 10',749.00,null,2),
  ('Gown box: small archival box','Wedding gown','Spencer Systems','040WNP','Pack of 5',239.00,null,3),
  ('Gown box: deep archival box','Wedding gown','Spencer Systems','30DWNP','Each',499.00,null,4),
  -- tags and labels
  ('Safety pins HS1','Tags and pins','Stelco Chemicals','SPINHS1','Box of 1440',29.55,null,1),
  ('POSprint ink cassette ERC-30/34/38','Tags and pins','Make Your Mark (Thermopatch)','ERC-30/34/38','Each',29.90,null,2),
  ('Tag rolls lavender','Tags and pins','Spencer Systems','WCTR-LAV','Box',159.00,null,3),
  ('Pre-spot tags','Tags and pins','Spencer Systems','IT25YE','Pack',15.00,null,4),
  ('Custom deluxe service tags','Tags and pins','Spencer Systems','IT58','Pack',15.00,null,5),
  ('Rush tags','Tags and pins','Spencer Systems','IT51','Pack',15.00,null,6),
  ('Defective condition tags','Tags and pins','Spencer Systems','FT33','Pack',15.00,null,7),
  ('Wet clean tags','Tags and pins','Spencer Systems','FT19','Pack',15.00,null,8),
  ('Hand clean tags','Tags and pins','Spencer Systems','IST-909','Pack',7.50,null,9),
  ('Hanger tags: customer notes','Tags and pins','Spencer Systems','HT20','Pack',45.00,null,10),
  ('Hanger tags: wet cleaning recommended','Tags and pins','Spencer Systems','HT80','Pack',39.95,null,11),
  ('Flag tags: personal attention pad','Tags and pins','UDS Pty Ltd','C1196','Pad',99.00,null,12),
  ('Flag tags: extra instruction pad','Tags and pins','UDS Pty Ltd','c145','Pad',99.00,null,13),
  -- sundries
  ('P3 staples','Sundries','Spencer Systems','S-31','Box',9.95,null,1),
  ('B8 staples','Sundries','Spencer Systems','S81','Box',9.95,null,2),
  ('Indelibond pens','Sundries','Spencer Systems','PN1','Box of 12',19.95,null,3),
  ('Iron covers','Sundries','UDS Pty Ltd','c1130','Each',19.60,null,4),
  ('Bostitch B8 stapler','Sundries','Spencer Systems','B8P','Each',69.95,null,5),
  ('Bostitch P3 stapler','Sundries','Spencer Systems','BP-3','Each',59.95,null,6),
  -- retail
  ('Evercare lint rollers','Retail','Spencer Systems','LR3','Box of 12',69.95,null,1),
  ('Lint brushes','Retail','UDS Pty Ltd','c802','Box of 12',103.95,null,2),
  ('Lint brush refills','Retail','UDS Pty Ltd','c112','Box',93.45,null,3),
  ('Tailor Made herbal anti-moth protector','Retail','Thurlby Herb Farm','TM-CP-18','Display of 18',124.36,null,4),
  ('Sneaker Laundry waterless cleaning kit','Retail','The Sneaker Laundry',null,'Each',30.00,null,5),
  -- plant spares
  ('Lower press mat','Plant spares','Spencer Systems','S1D511','Each',395.00,null,1),
  ('Press pad','Plant spares','Spencer Systems','SSY-47-EP','Each',179.00,null,2),
  ('Curtain press pad','Plant spares','Spencer Systems','SSY-AJAX-CURTAIN','Each',795.00,null,3)
) v(name, cat, sup, code, pack, cost, sell, sort)
on conflict (business_id, name) do nothing;

-- Chempower laundry chemicals as stock items too
insert into sameday.stock_items (business_id, name, category, supplier_id, pack, sort)
select b, c.name, 'Chemicals', (select id from sameday.stock_suppliers where business_id = b and name = 'Chempower'), null, 30
  from sameday.chemicals c where c.business_id = b and c.supplier ilike 'Chempower%'
on conflict (business_id, name) do nothing;

-- link stock items to the chemical register (for the SDS)
update sameday.stock_items i set chemical_id = c.id from sameday.chemicals c
 where i.business_id = b and c.business_id = b and i.chemical_id is null and i.category = 'Chemicals'
   and (lower(i.name) = lower(c.name)
     or lower(i.name) like lower(split_part(c.name, ' (', 1)) || '%'
     or (c.name ilike 'Perclean%' and i.name ilike 'Perclean%')
     or (c.name ilike 'Oily Type%' and i.name ilike 'Oily Type%'));

-- Josh packs, Annalise is backup
update sameday.crew set stock_role = 'packer', stock_location_id = fac
 where business_id = b and display_name in ('Joshua Thompson','Annalise Hudson');
-- South Kingsville front desk order for the counter
update sameday.crew set stock_role = 'store', stock_location_id = (select id from sameday.stock_locations where business_id = b and code = 'sth_kingsville')
 where business_id = b and team = 'Front desk' and stock_role is null;

-- store counter staff from Hangr Ops (no PIN yet; the office sets one under Stock > People)
insert into sameday.crew (business_id, display_name, is_active, team, eh_employee_id, stock_role, stock_location_id)
select b, v.n, true, 'Store counter', v.eh::bigint, 'store', (select id from sameday.stock_locations where business_id = b and code = v.loc)
from (values
  ('Hannah Greene','7585421','albert_park'),('Julia Reed','7585429','albert_park'),('Jake Marsh','13839945','albert_park'),
  ('Stella Smith','10535957','albert_park'),('Elian Clarkson','12738495','albert_park'),('Mandy Phung','13094540','albert_park'),
  ('Ivy Bertrand','13773701','albert_park'),('Jane Zorbas','13356102','albert_park'),('Livia Ogunsanya','11955644','albert_park'),
  ('Syd Smiedt','14311066','albert_park'),('Rhonda de Sieno','7585441','albert_park'),
  ('Bronwyn Millar','7585411','butler'),('Judy Nguyen','13043239','butler'),
  ('Marissa Gray','7585436','seddon'),('Neo Ewen-Jones','14005096','seddon'),('Blue Hall','10885580','seddon'),
  ('Debbie Brewer','7585416','werribee')
) v(n, eh, loc)
where not exists (select 1 from sameday.crew c where c.business_id = b and lower(c.display_name) = lower(v.n));
end $$;
