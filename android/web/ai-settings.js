// Seats 0 and 1 start each team. Tag partners occupy seats 2 and 3.
// Resolve on every prompt, including responses during the other team's turn.
export function advancedFor(engine,player){
 const seat=player+(engine.activeSeats?.[player]===1?2:0);
 return engine.advancedAI?.[seat]===true;
}

export function aiSwitch(on,action,seat){
 return `<button type="button" class="ai-switch" ${action} role="switch" aria-checked="${!!on}" aria-label="Advanced AI for ${seat}" title="Advanced AI for ${seat}. Evaluates card effects, plays around relics and prioritises damage when behind."><span>Advanced AI</span> <strong>${on?'On':'Off'}</strong></button>`;
}
