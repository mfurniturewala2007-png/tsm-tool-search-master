-- Seed initial tool synonyms (Section 5)
insert into public.synonyms (canonical, aliases)
values
  ('spanner', array['wrench', 'pana']),
  ('ratchet', array['socket wrench', 'socket driver']),
  ('allen key', array['hex key', 'hex wrench']),
  ('pliers', array['plier', 'plas']),
  ('locking pliers', array['mole grip', 'vise grip']),
  ('screwdriver', array['driver', 'screw driver']),
  ('torque wrench', array['torque spanner']),
  ('impact socket', array['impact driver socket'])
on conflict (canonical) do nothing;
