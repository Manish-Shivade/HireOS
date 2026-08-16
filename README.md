# HireOS

**HireOS** - a personal job search tracker with AI-estimated hire probability

Track job leads you're considering and applications you've submitted, see
counts and statuses at a glance, and get an AI-estimated probability of
being hired for each application based on how well your resume matches
the job description.

## Features

- **Leads** — jobs you're considering, not yet applied to
- **Applications** — jobs you've applied to, with status tracking (applied,
  interviewing, offer, rejected, withdrawn)
- **AI-estimated hire probability** — compares your resume against each
  job description using the Anthropic API and returns a probability
  percentage with reasoning
- **Stats dashboard** — counts by status, average probability, top-ranked
  opportunities
- Health check endpoint for monitoring
- Docker support for containerized deployment

## Prerequisites

- Node.js 18+ (uses the built-in `fetch` API)
- Docker & Docker Compose (for containerized deployment)
- npm
- An [Anthropic API key](https://console.anthropic.com/) — required for AI
  scoring to work; the app runs fine without one, but scoring calls will
  return `probability: null` with an explanatory message

## Installation

### Local Setup

1. Clone the repository:
```bash
git clone git@github.com:Manish-Shivade/HireOS.git
cd HireOS
```

2. Install dependencies:
```bash
npm install
```

3. Copy the env template and add your API key:
```bash
cp .env.example .env
# edit .env and set ANTHROPIC_API_KEY
```

4. Start the development server:
```bash
npm run dev    # with auto-reload
# or
npm start      # standard start
```

The server will be available at `http://localhost:3000`

### Docker Setup

1. Set `ANTHROPIC_API_KEY` in your shell or a `.env` file in the project root
   (docker-compose reads it automatically).

2. Build and run with Docker Compose:
```bash
docker-compose up --build
```

3. The application will be available through Nginx on the configured port

## Configuration

- **Port**: Configured via `PORT` environment variable (default: 3000)
- **ANTHROPIC_API_KEY**: Required for AI scoring — see `.env.example`
- **ANTHROPIC_MODEL**: Optional, defaults to `claude-sonnet-5`
- **Nginx**: See `nginx/nginx.conf` for reverse proxy configuration

## API Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/` | Welcome message and API info |
| GET | `/health` | Health check (used by Docker and load balancers) |
| GET | `/api/resume` | Get your stored resume |
| PUT | `/api/resume` | Set/update your resume text |
| GET | `/api/leads` | List all leads |
| POST | `/api/leads` | Add a lead (`company`, `role`, `source`, `notes`, `jobDescription`) |
| PATCH | `/api/leads/:id` | Update a lead |
| DELETE | `/api/leads/:id` | Remove a lead |
| POST | `/api/leads/:id/apply` | Convert a lead into an application (auto-scores it) |
| GET | `/api/applications` | List all applications |
| GET | `/api/applications/:id` | Get one application |
| POST | `/api/applications` | Add an application directly (auto-scores it) |
| PATCH | `/api/applications/:id` | Update status/fields (`applied`, `interviewing`, `offer`, `rejected`, `withdrawn`) |
| POST | `/api/applications/:id/score` | Re-run AI scoring for an application |
| GET | `/api/stats` | Counts by status, average probability, top opportunities |

## Project Structure

```
├── server.js              # Main Express server (routes)
├── lib/
│   └── scoring.js         # Anthropic API integration for hire-probability scoring
├── package.json           # Node.js dependencies
├── Dockerfile             # Docker image configuration
├── docker-compose.yml     # Docker Compose setup
├── nginx/
│   └── nginx.conf        # Nginx reverse proxy configuration
├── .env.example           # Required environment variables
├── setup.sh               # Setup script
├── deploy.sh               # Deployment script
└── README.md               # This file
```

## Scripts

- `npm start` - Start the production server
- `npm run dev` - Start development server with auto-reload

## Deployment

Use the provided deployment scripts:

```bash
./setup.sh    # Initial setup
./deploy.sh   # Deploy application
```

Or deploy using Docker Compose:

```bash
docker-compose up -d
```

## Data persistence

HireOS currently stores leads, applications, and your resume **in memory**
— all data resets when the server restarts. This is fine for personal use
while trying it out, but a real database (e.g. SQLite or Postgres) is on
the roadmap before relying on it long-term.

## Technology Stack

- **Runtime**: Node.js
- **Framework**: Express.js
- **AI Scoring**: Anthropic API (Claude)
- **Containerization**: Docker
- **Reverse Proxy**: Nginx

## License

All rights reserved

## Contact

Repository: [HireOS on GitHub](https://github.com/Manish-Shivade/HireOS)
