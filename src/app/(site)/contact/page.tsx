import ContactForm from "@/components/ContactForm";

// DRAFT title and description, pending Siona's sign-off.
export const metadata = {
  title: "Contact Us: Agave, Orders and the Deck",
  description:
    "Questions about agave, the Discovery Deck, an order or shipping? Send us a note and we will reply within 1 to 2 business days.",
  alternates: { canonical: "/contact" },
};

export default function ContactPage() {
  return (
    <section className="c-main">
      <div className="s-wrap">
        <div>
          <p className="s-eyebrow">Say hola</p>
          <h1>Get in Touch</h1>
          <p>
            Need help with an order, a shipping question, or anything else? Use the form and
            we&apos;ll take it from there.
          </p>
        </div>
        <div className="c-form">
          <ContactForm />
        </div>
      </div>
    </section>
  );
}
