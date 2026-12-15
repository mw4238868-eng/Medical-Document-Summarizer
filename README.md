# Medical Document Summarizer

## Project Overview

Medical Document Summarizer is an AI-powered application designed to help users understand medical documents by generating organized summaries.

Users can upload medical PDF documents or enter medical text manually and receive AI-generated summaries.

## Main Features

- Upload medical PDF documents.
- Enter medical text manually.
- Generate structured summaries using Google Gemini AI.
- Organize summaries into:
  - Condition
  - Findings
  - Medicines
  - Follow-up
  - Key Points
- Compare the original document with the generated summary.
- Ask questions about medical documents.
- View document history and reminders.
- Support Arabic.

## Technologies Used

- React Native and Expo – Mobile Application
- Node.js – Backend Server
- SQLite – Database
- Google Gemini AI – Medical Text Summarization
- Web Dashboard – Document and Summary Management

## Requirements

- Node.js version 22 or later.
- npm
- Expo Go (for running the mobile application on a phone).
- Google Gemini API key.

## Installation and Setup

1. Clone the repository:

   `git clone https://github.com/mw4238868-eng/Medical-Document-Summarizer.git`

2. Open the project folder:

   `cd Medical-Document-Summarizer`

3. Install dependencies:

   `npm install`

4. Configure the required Gemini API key and application settings in the server configuration. Do not upload API keys or secret tokens to GitHub.

## Running the Project

### Start the Backend Server

Open a terminal in the project folder and run:

`node server.js`

### Start the Mobile Application

Open another terminal in the project folder and run:

`npx expo start`

Follow the Expo instructions to run the application on a device or emulator.

### Run the Web Version

To start the web version, run:

`npm run web`

## Important Notes

- Keep API keys and secret tokens private.
- Do not upload `.env` files or other files containing secrets.
- Use sample or fictional medical documents for testing.
- AI-generated summaries are for informational purposes only and must not replace professional medical advice.

## Repository

GitHub: https://github.com/mw4238868-eng/Medical-Document-Summarizer

## Team

Smart Skills Team
