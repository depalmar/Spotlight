// Match meter scale: one amber hue in five steps, brighter = stronger match.
// Used by the match meter, the job page's score bar and the factor bars.
const METER_FILL = ['bg-meter-1', 'bg-meter-1', 'bg-meter-2', 'bg-meter-3', 'bg-meter-4', 'bg-meter-5'];

export const meterStep = (score) => (score >= 80 ? 5 : score >= 70 ? 4 : score >= 60 ? 3 : score >= 50 ? 2 : 1);
export const meterFillClass = (score) => METER_FILL[meterStep(score)];
