import { redirect } from 'next/navigation';

interface PaymentConfirmationPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function PaymentConfirmationPage({
  searchParams,
}: PaymentConfirmationPageProps) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') query.set(key, value);
  }

  redirect(`/mock-gateway?${query.toString()}`);
}
