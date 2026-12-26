/* Position is interpolated by the existing RK4 stages. The two external
 * load inputs are constant over this step and never reset motor states. */
#define stepReference advanceReference
#include "wasm-reference-integrator.c"
#undef stepReference

void stepLoaded(double h, double startMm, double endMm, double forceN, double removedMassKg)
{
    if (!__builtin_isfinite(forceN) || !(removedMassKg >= 0.0 && removedMassKg < TABLE_MASS_KG))
        __builtin_trap();
    FORCE_N = forceN;
    REMOVED_MASS_KG = removedMassKg;
    advanceReference(h, startMm, endMm);
}

void stepReference(double h, double startMm, double endMm)
{
    stepLoaded(h, startMm, endMm, 0.0, 0.0);
}
