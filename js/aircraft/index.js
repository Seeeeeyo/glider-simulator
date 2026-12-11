// Complete 16-Aircraft Fleet: 7 Competition/Trainer Sailplanes + 9 Iconic Small Powered Aircraft.
import ask21 from './ask21.js';
import discus2 from './discus2.js';
import ventus2 from './ventus2.js';
import asg29 from './asg29.js';
import arcus from './arcus.js';
import js1 from './js1.js';
import fox from './fox.js';

import c172s from './c172s.js';
import sr22 from './sr22.js';
import da40 from './da40.js';
import pa28 from './pa28.js';
import c182t from './c182t.js';
import c152 from './c152.js';
import j3 from './j3.js';
import dr400 from './dr400.js';
import extra300 from './extra300.js';

export const SAILPLANES = { ask21, discus2, ventus2, asg29, arcus, js1, fox };
export const SMALL_AIRCRAFT = { c172s, sr22, da40, pa28, c182t, c152, j3, dr400, extra300 };
export const AIRCRAFT = { ...SAILPLANES, ...SMALL_AIRCRAFT };
export const DEFAULT_AIRCRAFT = 'ask21';
export const TOWPLANE = dr400;
