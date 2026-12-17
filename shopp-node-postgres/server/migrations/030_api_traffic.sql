CREATE TABLE api_traffic_daily (
  day date NOT NULL,
  account text NOT NULL,
  service text NOT NULL,
  requests bigint NOT NULL,
  received bigint NOT NULL,
  sent bigint NOT NULL,
  errors bigint NOT NULL,
  PRIMARY KEY(day, account, service)
);
