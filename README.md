# Medical Document Summarizer

## Project Overview
Medical Document Summarizer is an AI-powered application that helps users summarize medical documents and understand their important information in an organized way.

The system allows users to upload PDF files or enter medical text and receive an AI-generated summary.

## Main Features
- Upload medical PDF documents.
- Enter medical text manually.
- Generate structured summaries using Google Gemini AI.
- Display the summary in sections:
  - Condition
  - Findings
  - Medicines
  - Follow-up
  - Key Points
- Compare the original text with the generated summary.
- Ask questions about the medical document.
- View document history and reminders.
- Support Arabic.

## Technologies Used
- React Native and Expo for the mobile application.
- Node.js for the backend server.
- SQLite for database storage.
- Google Gemini AI for medical text summarization.
- Web Dashboard for managing documents and summaries.

## Requirements
- Node.js version that supports the built-in `node:sqlite` module.
- npm.
- Expo Go for running the mobile application on a phone.
- Google Gemini API key.

## Installation and Setup

1. Clone or download the project from GitHub.
2. Open the project folder in the terminal.
3. Install the project dependencies:

   `npm install`

4. Configure the required Gemini API key and model settings in the server
