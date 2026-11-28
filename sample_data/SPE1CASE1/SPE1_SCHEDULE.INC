-- =============================================================================
-- SPE1 Schedule (Odeh 1981): 10 Years = 3650 Days
-- Gas Injector INJ at (1,1,1): 100 MMscf/d (100,000 Mscf/d), max BHP 9014.7 psia
-- Oil Producer PROD at (10,10,3): 20,000 STB/d, min BHP 1000 psia
-- =============================================================================

WELSPECS
  'INJ'   'G'   1   1   8335.0  'GAS' /
  'PROD'  'G'  10  10   8400.0  'OIL' /
/

COMPDAT
  'INJ'    1   1   1   1  'OPEN'  1*  1*  0.5  1*  0.0 /
  'PROD'  10  10   3   3  'OPEN'  1*  1*  0.5  1*  0.0 /
/

WCONINJE
  'INJ'   'GAS'  'OPEN'  'RATE'  100000.0  1*  9014.7 /
/

WCONPROD
  'PROD'  'OPEN'  'ORAT'  20000.0  1*  1*  1*  1*  1000.0 /
/

-- 40 quarterly report steps = 3650 days (10 years)
TSTEP
  40*91.25 /
