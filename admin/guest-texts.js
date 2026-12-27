// Ours, not part of the CMS. The texts of the form without an account, one block for each language.
// The name of a block is the language of the CMS, the name of its file in locales/. lang is what the page of the intake
// Worker gets, so it is the tag of a file in intake/public/lang/. To add a language, see docs/cms.md.
// save is the word the CMS has on its Save button in that language.
window.GUEST_TEXTS = {
  en: {
    lang: 'en',
    dir: 'ltr',
    go: 'Continue without an account',
    go_note: 'You fill in the form, and a bot opens the pull request for you.',
    save: 'Save',
    note: 'You add a Thing without an account. Fill in the form and choose Save. Nothing is sent yet. The Send button is on the next page.',
    back: 'Back to the start',
    other_thing: 'This is the address of another Thing. The UUID in it must be the Thing UUID above.',
    failed: 'The next page did not open. Nothing was sent, and what you typed is still here.',
    next: 'Open the next page',
    form: 'Back to the form',
  },
  ar: {
    lang: 'ar-EG',
    dir: 'rtl',
    go: 'كمل من غير حساب',
    go_note: 'هتملا النموذج، وبوت هيفتح الـ pull request بدالك.',
    save: 'حفظ',
    note: 'إنت بتضيف جهاز من غير حساب. املا النموذج واختار حفظ. لسه مفيش حاجة هتتبعت. زرار الإرسال في الصفحة اللي بعدها.',
    back: 'ارجع للبداية',
    other_thing: 'ده عنوان جهاز تاني. الـ UUID اللي فيه لازم يبقى نفس كود الجهاز اللي فوق.',
    failed: 'الصفحة اللي بعدها مفتحتش. مفيش حاجة اتبعتت، واللي كتبته لسه موجود.',
    next: 'افتح الصفحة اللي بعدها',
    form: 'ارجع للنموذج',
  },
};
window.guestBlock = (lang = '') => window.GUEST_TEXTS[lang] ?? window.GUEST_TEXTS[lang.split('-')[0]];
// The CMS sets lang of the page. A language with no block here gets English, like the CMS itself.
window.guestTexts = () => window.guestBlock(document.documentElement.lang) ?? window.GUEST_TEXTS.en;
