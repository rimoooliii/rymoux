// The host supplies one activity. Gestures are temporary layers and never
// replace the host's decision, including when an event arrives mid-gesture.
const mageActivities = {
  idle: '空闲', thinking: '思考', working: '执行', waiting: '等待授权',
  done: '完成', failed: '失败', sleep: '小憩'
};

function magePerformance() {
  const motion = mageMotion();
  const { sin, exp, min, max } = Math;
  const mix = (a,b,u) => a + (b-a)*u;
  const ease = (x) => {
    const u = max(0,min(1,x));
    return u*u*(3-2*u);
  };
  let status = 'idle', time = 0, age = 0, quiet = 0;
  let action = '', since = 0, lastTap = -1, count = 0;
  let lag = 0, velocity = 0, dragSpeed = 0;
  let angle = 0, speed = .017;
  const weights = Object.fromEntries([...Object.keys(mageActivities),'pet','book','pout','tap'].map(k => [k,0]));
  function setStatus(next) {
    if (!Object.hasOwn(mageActivities,next) || status === next) return;
    status = next;
    age = quiet = 0;
  }
  function touch(part) {
    quiet = 0;
    count = time-lastTap < .55 ? count+1 : 1;
    lastTap = time;
    action = count >= 3 ? 'pout' : part;
    since = 0;
  }
  function drag(speed) {
    dragSpeed = Math.tanh(speed/750);
    quiet = 0;
  }
  function advance(dt, pointer) {
    time += dt; age += dt; since += dt;
    quiet = pointer ? 0 : quiet+dt;
    const activity = status === 'idle' && quiet >= 90 ? 'sleep' : status;
    const duration = {pet:1.68,book:1.6,pout:1.85,tap:1.05}[action];
    if (since >= duration) action = '';
    for (const key in weights) {
      const target = key === activity ? 1 : key === action ? ease((duration-since)/.55) : 0;
      weights[key] = mix(weights[key],target,1-exp(-dt*(key===action?15:7)));
      if (Math.abs(target-weights[key]) < .0001) weights[key] = target;
    }
    // Horizontal acceleration displaces the tips more than the roots.
    for(let left=dt;left>0;left-=1/120) {
      const h=min(left,1/120);
      velocity += h*(145*(dragSpeed-lag)-16*velocity);
      lag += h*velocity;
      dragSpeed *= exp(-11*h);
    }
    const {thinking,working,waiting,done,failed,sleep,pet,book,pout,tap} = weights;
    // Integrate velocity so changes of activity never reset the dial's phase.
    const targetSpeed=.017+.044*thinking+.221*working-.013*sleep-.017*waiting;
    speed=activity==='failed' ? 0 : mix(speed,targetSpeed,1-exp(-dt*1.55));
    angle+=speed*dt;
    const play = min(1,pet+book+pout+tap);
    const read = (thinking+working)*(1-play);
    const rest = sleep*(1-play);
    const scan = sin(time*2.8);
    const attention = min(1,read+waiting+failed+rest+play);
    let look = pointer;
    if (attention>.001) {
      const [x,y] = pointer || [0,0];
      look = [x*(1-attention)+read*(-.76+.22*scan*working)+failed*.42-pout*.96,
              y*(1-attention)+read*(.42+.55*working)+rest*.6-waiting*.25-book*.39-pout*.31];
    }
    const s=motion(dt,look);
    const nod = done*ease(age/.38)*ease((1.08-age)/.7);
    const startle = book*exp(-since*3.3);
    const shake = failed*sin(age*9)*exp(-age*1.55);
    s.breath = mix(s.breath,.78*sin(time*.89),rest);
    s.nod += -.069*read+.091*waiting-.064*rest+.064*pet-.042*book+.084*pout+.062*shake-.045*failed+.023*tap;
    s.turn += -3.6*read+2.4*waiting-3.8*rest+4.5*pet+4.2*pout+2*shake;
    s.dip = (2+working*(5+.8*scan))*read-4.1*waiting+10*rest+8*nod+3*pet-5*startle+3*failed;
    s.lean += -.007*read+.009*rest+.007*pet+.009*book;
    s.hold = (.25+.55*working)*read+1.3*book+.42*pout+.28*waiting;
    s.smile = .84*pet+.75*done+.55*tap-.68*pout-.5*failed;
    s.blush = .68*pet+.51*pout+.33*book;
    s.brow = .95*waiting+.73*book-.85*failed-.94*pout;
    s.blink = max(s.blink,rest,pet*ease((1.29-since)/.41),nod);
    s.hair = Array.from(s.hair);
    s.hair[0] += .023*lag; s.hair[1] += .067*lag;
    s.hair[2] += .016*lag; s.hair[3] += .045*lag;
    s.hair[4] += .014*lag; s.hair[5] += .15*lag-.26*s.nod;
    s.hair[7] += .045*lag;
    s.time=time; s.age=age; s.since=since; s.weights={...weights};
    s.angle=angle;
    s.activity=activity; s.action=action;
    return s;
  }
  return { advance, setStatus, touch, drag };
}
