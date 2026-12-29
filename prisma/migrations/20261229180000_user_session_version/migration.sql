-- Permite encerrar as sessões abertas quando a senha muda.
ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
