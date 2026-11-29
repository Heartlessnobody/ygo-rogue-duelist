import campaign as game,storage,unlocks
from content import CHARACTERS,PLAYABLE_IDS

SHADOW_BETTING='feature:shadow-betting'

def opening_duel_loss(run,won):
 """A lost Opening Duel: the first duel of a solo run's first journey, against a tutorial deck. Tag, secret runs and Solo
 Copycat (whose first duel is a Tier 1 deck) don't count; Easy runs never reach the profile."""
 import content
 if won or run.get('stage')!='gameover' or run.get('loop') or run.get('history_mode')=='tag' or run.get('secret_challenge'):return False
 if run.get('round',0)!=0 or content.deck_round(run)!=0:return False
 last=(run.get('timeline') or [{}])[-1]
 return last.get('duel')==1 and not last.get('won') and int(last.get('opponent',-1)) in content.TUTORIAL_OPPONENTS

def entries(profile=None):
 p=profile or storage.profile();rows=[]
 for i in PLAYABLE_IDS[2:]:
  metric,target=game.unlock_rule(i)
  value=int(int(metric.split(':')[1]) in p['won_as']) if metric.startswith('won_as:') else p.get(metric,0)
  if 'character:'+str(i) in p.get('synced_achievements',[]):value=max(value,target)
  rows.append(dict(id='character:'+str(i),name=CHARACTERS[i]['name'],reward='Unlock duelist',description=game.unlock_text(i),value=value,target=target,done=value>=target or 'character:'+str(i) in p.get('synced_achievements',[]),cumulative=metric in ('victories','wins','singles_bought','dice_and_coins'),testing=i in p['unlocked'] and value<target))
 import sleeve_progress
 rows+=sleeve_progress.achievements(p)
 # Shadow Betting minigame (user, 2026-11-29): the hint names the weakest opponent; losing a run's Opening Duel earns it.
 done=bool(p.get('shadow_betting_unlocked'))
 rows.append(dict(id=SHADOW_BETTING,name='Shadow Betting',reward='Unlock minigame',description='Lose to the weakest opponent in the game.',value=int(done),target=1,done=done,cumulative=False,testing=False,image='menu/83241722.jpg'))
 for row in rows:
  kind,key=row['id'].split(':',1)
  if kind in ('sleeve','feature'):continue
  row['image']=CHARACTERS[int(key)]['sprite'] if kind=='character' else 'packs/'+key+'.jpg' if kind=='pack' else 'cards/'+str(game.BY_NAME[key]['id'] if key in game.BY_NAME else key)+'.jpg'
 return rows
