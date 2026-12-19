const TELEGRAM_BOT_USERNAME = (
  process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "TamdanNews_bot"
)
  .trim()
  .replace(/^@/, "");

export const faqData = [
  {
    question: "What is TAMDAN?",
    answer: "TAMDAN is a personalized news curation service designed to keep you informed without the noise of social media. It gathers the latest stories according to your chosen interests, creates clear summaries, and delivers them directly to you every morning."
  },
  {
    question: "How does TAMDAN work?",
    answer: "You select up to 5 custom topics or areas of interest on your profile. Every morning, our system searches trusted global and local news publishers, selects the most important and recent articles, summarizes the key points, and delivers them directly to your Telegram or email with links to original sources."
  },
  {
    question: "How and when will I receive my personalized news digest?",
    answer: `Your daily news edition is prepared and delivered every morning at 7:00 AM. You can receive it directly via Telegram through our official bot (@${TELEGRAM_BOT_USERNAME}), check it in your email, or browse it anytime on our website under the Edition tab.`
  },
  {
    question: "How do I choose or update my topics of interest?",
    answer: "Simply log in to your account, visit the Interests page, and enter the topics you care about (such as AI & Tech, Global Economy, Climate, or Cybersecurity). You can edit or change your selected topics anytime, and your next morning digest will automatically reflect your new choices."
  },
  {
    question: "How does TAMDAN ensure news freshness and accuracy?",
    answer: "We only source news published within the past 24 hours from reputable, verified journalistic outlets. Our curation filters out clickbait, duplicate stories, and unverified rumors so that you receive only accurate, essential information."
  },
  {
    question: "Is TAMDAN free to use?",
    answer: "Yes, TAMDAN is completely free. You can create an account, customize your topics, and connect with our Telegram bot without any subscription fees or hidden costs."
  },
  {
    question: "What if I have a question or need help?",
    answer: "If you have any questions or feedback, you can type your message in the inquiry box at the bottom of this page. Our team reviews incoming questions and will reply to you directly via Telegram, email, or in your question history on this website."
  }
];
