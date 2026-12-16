-- Der Auto-Tipp hatte für „Größter Elo-Zuwachs“ (Winter 2026) noch den
-- ausgeschiedenen Yonatan G. gewählt; sein Platz ging an Thomas H.
do $$
declare
  changed_rows integer;
begin
  update public.prediction_bonus_selections as selection
  set answer = 'thomas_h'
  from public.profiles as profile
  where profile.id = selection.user_id
    and profile.is_benchmark
    and selection.question_id = 'winter-2026-bonus-elo'
    and selection.answer = 'yonatan_g';

  get diagnostics changed_rows = row_count;
  if changed_rows <> 1 then
    raise exception 'Erwartet genau einen Auto-Tipp mit yonatan_g, gefunden: %', changed_rows;
  end if;
end;
$$;
