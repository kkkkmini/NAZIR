CREATE TABLE IF NOT EXISTS public.marketing_counts (
  day date NOT NULL,
  hour smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
  source varchar(20) NOT NULL,
  campaign varchar(24) NOT NULL,
  creative varchar(24) NOT NULL,
  device varchar(10) NOT NULL,
  event varchar(24) NOT NULL,
  hits integer NOT NULL DEFAULT 0 CHECK (hits >= 0),
  PRIMARY KEY(day,hour,source,campaign,creative,device,event)
);
