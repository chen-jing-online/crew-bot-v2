import accordionist from "./figures/accordionist.json";
import archer from "./figures/archer.json";
import ballerina from "./figures/ballerina.json";
import basketballShooter from "./figures/basketball-shooter.json";
import bookReader from "./figures/book-reader.json";
import boxCarrier from "./figures/box-carrier.json";
import boxer from "./figures/boxer.json";
import bucketCarrier from "./figures/bucket-carrier.json";
import chef from "./figures/chef.json";
import climber from "./figures/climber.json";
import cyclist from "./figures/cyclist.json";
import doctor from "./figures/doctor.json";
import downwardDog from "./figures/downward-dog.json";
import drummer from "./figures/drummer.json";
import elderWithCane from "./figures/elder-with-cane.json";
import fencer from "./figures/fencer.json";
import fishingPerson from "./figures/fishing-person.json";
import flutist from "./figures/flutist.json";
import golfer from "./figures/golfer.json";
import guitarist from "./figures/guitarist.json";
import handstander from "./figures/handstander.json";
import harpist from "./figures/harpist.json";
import hiker from "./figures/hiker.json";
import hulaHooper from "./figures/hula-hooper.json";
import jumpRoper from "./figures/jump-roper.json";
import kayaker from "./figures/kayaker.json";
import kiteFlyer from "./figures/kite-flyer.json";
import ladderCarrier from "./figures/ladder-carrier.json";
import mailCarrier from "./figures/mail-carrier.json";
import mechanic from "./figures/mechanic.json";
import megaphoneShouter from "./figures/megaphone-shouter.json";
import mover from "./figures/mover.json";
import painter from "./figures/painter.json";
import parentAndKid from "./figures/parent-and-kid.json";
import photographer from "./figures/photographer.json";
import pianist from "./figures/pianist.json";
import presenter from "./figures/presenter.json";
import rockGuitarist from "./figures/rock-guitarist.json";
import saxophonist from "./figures/saxophonist.json";
import showerPerson from "./figures/shower-person.json";
import singer from "./figures/singer.json";
import skateboarder from "./figures/skateboarder.json";
import skier from "./figures/skier.json";
import sleeper from "./figures/sleeper.json";
import splits from "./figures/splits.json";
import stretcher from "./figures/stretcher.json";
import strollerPusher from "./figures/stroller-pusher.json";
import suitcaseTraveler from "./figures/suitcase-traveler.json";
import sweeper from "./figures/sweeper.json";
import swimmer from "./figures/swimmer.json";
import tennisPlayer from "./figures/tennis-player.json";
import umbrellaWalker from "./figures/umbrella-walker.json";
import violinist from "./figures/violinist.json";
import waiter from "./figures/waiter.json";
import weightlifter from "./figures/weightlifter.json";
import yogaTree from "./figures/yoga-tree.json";
import { type StickFigure, stickFigureSchema } from "./stick-schema";

/**
 * Every stick figure, parsed once, in the order they were added: an earlier avatar seed picks among
 * them by position, so a new figure goes at the end. `bun run stick:verify` checks the rules the schema
 * cannot.
 */
export const STICK_FIGURES: readonly StickFigure[] = [
  stickFigureSchema.parse(guitarist),
  stickFigureSchema.parse(umbrellaWalker),
  stickFigureSchema.parse(fishingPerson),
  stickFigureSchema.parse(sleeper),
  stickFigureSchema.parse(yogaTree),
  stickFigureSchema.parse(basketballShooter),
  stickFigureSchema.parse(bookReader),
  stickFigureSchema.parse(archer),
  stickFigureSchema.parse(bucketCarrier),
  stickFigureSchema.parse(sweeper),
  stickFigureSchema.parse(strollerPusher),
  stickFigureSchema.parse(parentAndKid),
  stickFigureSchema.parse(elderWithCane),
  stickFigureSchema.parse(boxCarrier),
  stickFigureSchema.parse(suitcaseTraveler),
  stickFigureSchema.parse(showerPerson),
  stickFigureSchema.parse(megaphoneShouter),
  stickFigureSchema.parse(painter),
  stickFigureSchema.parse(ladderCarrier),
  stickFigureSchema.parse(chef),
  stickFigureSchema.parse(doctor),
  stickFigureSchema.parse(photographer),
  stickFigureSchema.parse(presenter),
  stickFigureSchema.parse(waiter),
  stickFigureSchema.parse(mechanic),
  stickFigureSchema.parse(mailCarrier),
  stickFigureSchema.parse(mover),
  stickFigureSchema.parse(rockGuitarist),
  stickFigureSchema.parse(drummer),
  stickFigureSchema.parse(accordionist),
  stickFigureSchema.parse(pianist),
  stickFigureSchema.parse(saxophonist),
  stickFigureSchema.parse(harpist),
  stickFigureSchema.parse(flutist),
  stickFigureSchema.parse(violinist),
  stickFigureSchema.parse(singer),
  stickFigureSchema.parse(tennisPlayer),
  stickFigureSchema.parse(weightlifter),
  stickFigureSchema.parse(hulaHooper),
  stickFigureSchema.parse(fencer),
  stickFigureSchema.parse(cyclist),
  stickFigureSchema.parse(swimmer),
  stickFigureSchema.parse(kayaker),
  stickFigureSchema.parse(skier),
  stickFigureSchema.parse(boxer),
  stickFigureSchema.parse(golfer),
  stickFigureSchema.parse(skateboarder),
  stickFigureSchema.parse(jumpRoper),
  stickFigureSchema.parse(hiker),
  stickFigureSchema.parse(climber),
  stickFigureSchema.parse(kiteFlyer),
  stickFigureSchema.parse(downwardDog),
  stickFigureSchema.parse(handstander),
  stickFigureSchema.parse(splits),
  stickFigureSchema.parse(ballerina),
  stickFigureSchema.parse(stretcher),
];

export function stickFigureById(id: string): StickFigure | undefined {
  return STICK_FIGURES.find((figure) => figure.id === id);
}
