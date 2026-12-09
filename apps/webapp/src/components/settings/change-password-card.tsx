import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "@refref/ui/components/toast";
import { Button } from "@refref/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@refref/ui/components/ui/card";
import { FieldError } from "@refref/ui/components/ui/field";
import { Input } from "@refref/ui/components/ui/input";
import {
  authErrorMessage,
  newPasswordPlaceholder,
  passwordLength,
} from "@refref/ui/lib/auth-ui";
import { authClient } from "../../lib/auth-client";
import { Field } from "../form-field";

/**
 * Changes the password of the signed-in user. Better Auth checks the current
 * password and signs out the other sessions of the user.
 */
export function ChangePasswordCard() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const change = useMutation({
    mutationFn: async () => {
      const result = await authClient.changePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions: true,
      });
      if (result.error)
        throw new Error(
          authErrorMessage(result.error) ??
            result.error.message ??
            "The password was not changed. Try again.",
        );
    },
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      toast.success("Your password is changed.");
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    change.mutate();
  }

  return (
    <Card>
      <form onSubmit={submit}>
        <CardHeader>
          <CardTitle>Password</CardTitle>
          <CardDescription>
            Change the password of your account. Your other sessions are signed
            out.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid max-w-sm gap-4 py-4">
          <Field id="current-password" label="Current password">
            <Input
              id="current-password"
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </Field>
          <Field id="new-password" label="New password">
            <Input
              id="new-password"
              type="password"
              required
              minLength={passwordLength.minLength}
              maxLength={passwordLength.maxLength}
              placeholder={newPasswordPlaceholder}
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </Field>
          <FieldError>{change.error?.message}</FieldError>
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" disabled={change.isPending}>
            Change password
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
