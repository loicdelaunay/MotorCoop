import type { Goal } from './lib/solver';
import { docksPlans } from './plans-docks';
import { foundryPlans } from './plans-foundry';
import { skylinePlans } from './plans-skyline';
/** Plans de coopération : qui fait quoi, dans quel ordre, pour que le bot termine les niveaux à deux. */
export const PLANS: Record<string, Goal[]> = { ...docksPlans, ...foundryPlans, ...skylinePlans };
