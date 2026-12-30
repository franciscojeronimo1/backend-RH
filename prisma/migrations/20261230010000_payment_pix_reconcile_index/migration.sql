-- Acelera a conferência diária dos Pix pendentes.
CREATE INDEX "Payment_pixStatus_pixExpiresAt_idx" ON "Payment"("pixStatus", "pixExpiresAt");
