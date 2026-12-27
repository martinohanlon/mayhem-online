/** One tick of input for one ship, as a bitfield (also the future network payload). */
export const Input = { LEFT: 1, RIGHT: 2, THRUST: 4, SHIELD: 8, FIRE: 16 } as const;
