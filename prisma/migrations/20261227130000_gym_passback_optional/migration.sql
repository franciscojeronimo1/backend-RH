-- Tempo entre entradas passa a ser opcional e começa desligado.
ALTER TABLE "GymSettings"
  ADD COLUMN IF NOT EXISTS "accessPassbackEnabled" BOOLEAN NOT NULL DEFAULT false;
